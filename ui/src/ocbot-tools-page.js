// OC Bot Tools settings page (Settings → Tools → OC Bot Tools).
// Uses DS Bot's native settings classes and calls only the /api/bot endpoint.
import { createElement as h, Fragment, useCallback, useEffect, useRef, useState } from 'react'

const ZH = typeof navigator !== 'undefined' && (navigator.language || '').toLowerCase().startsWith('zh')
const label = (zh, en) => (ZH ? zh : en)

const call = async (endpoint, payload = {}) => {
  const response = await fetch('/api/bot', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ endpoint, payload }),
  })
  return response.json()
}

const errorText = (failure, fallback) => failure?.message || fallback
const sizeText = (bytes) => {
  const n = Number(bytes) || 0
  if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB'
  if (n >= 1024) return (n / 1024).toFixed(1) + ' KB'
  return n + ' B'
}

function Btn({ children, onClick, disabled = false, primary = false }) {
  return h('button', {
    type: 'button',
    className: primary ? 'bt-send bt-soft-sm' : 'bt-soft bt-soft-sm',
    disabled,
    onClick,
  }, children)
}

function Row({ label: title, hint = null, children = null, stack = false }) {
  return h('div', { className: stack ? 'bt-set-row bt-bs-stack' : 'bt-set-row' },
    h('div', { className: 'bt-set-copy' },
      h('span', null, title),
      hint ? h('span', { className: 'bt-set-hint' }, hint) : null),
    children ? h('div', { className: 'bt-set-control' }, children) : null)
}

function Section({ title, action = null, children }) {
  return h('section', { className: 'bt-set-section' },
    action ? h('div', { className: 'bt-la-sec-head' }, h('h3', null, title), action) : h('h3', null, title),
    h('div', { className: 'bt-set-card' }, children))
}

function McpSection() {
  const blank = () => ({ name: '', transport: 'stdio', command: '', argsText: '', envText: '', url: '', headersText: '' })
  const [servers, setServers] = useState([])
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(blank)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState('')

  const load = useCallback(async () => {
    try {
      const answer = await call('mcp-list')
      if (answer?.ok === true) setServers(answer.value?.servers || [])
      else setStatus(answer?.error?.message || label('读取失败', 'Could not load MCP servers'))
    } catch (failure) {
      setStatus(errorText(failure, label('读取失败', 'Could not load MCP servers')))
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const parseMap = (text, name) => {
    if (text.trim() === '') return {}
    let value
    try { value = JSON.parse(text) } catch { throw new Error(label(name + ' 必须是有效 JSON', name + ' must be valid JSON')) }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label(name + ' 必须是 JSON 对象', name + ' must be a JSON object'))
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, String(item)]))
  }

  const save = async (event) => {
    event.preventDefault()
    setBusy(true)
    setStatus(label('保存中…', 'Saving…'))
    try {
      const name = draft.name.trim()
      const payload = { name, transport: draft.transport }
      if (draft.transport === 'stdio') {
        if (draft.command.trim() === '') throw new Error(label('请输入命令', 'Enter a command'))
        payload.command = draft.command.trim()
        payload.args = draft.argsText.split('\n').map((line) => line.trim()).filter(Boolean)
        payload.env = parseMap(draft.envText, label('环境变量', 'Environment'))
      } else {
        if (draft.url.trim() === '') throw new Error(label('请输入 URL', 'Enter a URL'))
        payload.url = draft.url.trim()
        payload.headers = parseMap(draft.headersText, label('请求头', 'Headers'))
      }
      const answer = await call('mcp-save', payload)
      if (answer?.ok !== true) throw new Error(answer?.error?.message || label('保存失败', 'Save failed'))
      setDraft(blank())
      setOpen(false)
      setStatus('')
      await load()
    } catch (failure) {
      setStatus(errorText(failure, label('保存失败', 'Save failed')))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (server) => {
    if (confirming !== server.name) {
      setConfirming(server.name)
      setTimeout(() => setConfirming((current) => (current === server.name ? '' : current)), 3000)
      return
    }
    setConfirming('')
    setBusy(true)
    try {
      const answer = await call('mcp-delete', { name: server.name })
      if (answer?.ok !== true) throw new Error(answer?.error?.message || label('删除失败', 'Delete failed'))
      await load()
    } catch (failure) {
      setStatus(errorText(failure, label('删除失败', 'Delete failed')))
    } finally {
      setBusy(false)
    }
  }

  const toggle = async (server, connect) => {
    setBusy(true)
    try {
      const answer = await call(connect ? 'mcp-connect' : 'mcp-disconnect', { name: server.name })
      if (answer?.ok !== true) throw new Error(answer?.error?.message || label('操作失败', 'Action failed'))
      await load()
    } catch (failure) {
      setStatus(errorText(failure, label('操作失败', 'Action failed')))
    } finally {
      setBusy(false)
    }
  }

  const stateText = (server) => ({
    connected: label('已连接', 'Connected'),
    pending: label('连接中…', 'Connecting…'),
    disabled: label('已停用', 'Disabled'),
    failed: label('失败', 'Failed'),
    needs_auth: label('需要登录', 'Needs sign-in'),
  }[server.status] || server.status || label('未知', 'Unknown'))

  const field = (title, input) => h('label', { className: 'bt-set-row bt-bs-stack' },
    h('span', { className: 'bt-set-copy' }, h('span', { className: 'bt-bs-label' }, title)),
    input)

  return h(Section, {
    title: label('MCP 服务器', 'MCP servers'),
    action: h('div', { style: { display: 'flex', gap: '6px' } },
      h(Btn, { onClick: () => void load(), disabled: busy }, label('刷新', 'Refresh')),
      h(Btn, { primary: true, onClick: () => setOpen((value) => !value), disabled: busy }, open ? label('取消', 'Cancel') : label('添加服务器', 'Add server'))),
  },
  open
    ? h('form', { className: 'bt-set-card bt-task-form', onSubmit: save, style: { marginBottom: '8px' } },
        field(label('名称', 'Name'), h('input', { className: 'bt-input', value: draft.name, maxLength: 64, spellCheck: false, placeholder: 'my-tool', onChange: (event) => setDraft({ ...draft, name: event.target.value }) })),
        field(label('连接方式', 'Connection'), h('select', { className: 'bt-input', value: draft.transport, onChange: (event) => setDraft({ ...draft, transport: event.target.value }) },
          h('option', { value: 'stdio' }, label('本地命令', 'Local command')),
          h('option', { value: 'http' }, label('HTTP 服务器', 'HTTP server')))),
        draft.transport === 'stdio'
          ? h(Fragment, null,
              field(label('命令', 'Command'), h('input', { className: 'bt-input', value: draft.command, spellCheck: false, placeholder: 'npx', onChange: (event) => setDraft({ ...draft, command: event.target.value }) })),
              field(label('参数（每行一个）', 'Arguments (one per line)'), h('textarea', { className: 'bt-input bt-input-area', rows: 2, value: draft.argsText, spellCheck: false, onChange: (event) => setDraft({ ...draft, argsText: event.target.value }) })),
              field(label('环境变量 JSON', 'Environment JSON'), h('textarea', { className: 'bt-input bt-input-area', rows: 2, value: draft.envText, spellCheck: false, placeholder: '{"API_KEY":"..."}', onChange: (event) => setDraft({ ...draft, envText: event.target.value }) })))
          : h(Fragment, null,
              field('URL', h('input', { className: 'bt-input', value: draft.url, spellCheck: false, placeholder: 'https://example.com/mcp', onChange: (event) => setDraft({ ...draft, url: event.target.value }) })),
              field(label('请求头 JSON', 'Headers JSON'), h('textarea', { className: 'bt-input bt-input-area', rows: 2, value: draft.headersText, spellCheck: false, placeholder: '{"Authorization":"Bearer ..."}', onChange: (event) => setDraft({ ...draft, headersText: event.target.value }) }))),
        h('div', { className: 'bt-set-row bt-task-foot' },
          h('span', { className: 'bt-set-hint', role: 'status' }, status),
          h('button', { type: 'submit', className: 'bt-send bt-soft-sm', disabled: busy }, label('保存', 'Save'))))
    : null,
  servers.length === 0
    ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint' }, label('还没有 MCP 服务器。', 'No MCP servers yet.')))
    : servers.map((server) => h('div', { key: server.name, className: 'bt-set-row' },
        h('div', { className: 'bt-set-copy' },
          h('span', null, server.name),
          h('span', { className: 'bt-set-hint' }, stateText(server) + (server.error ? ': ' + server.error : ''))),
        h('div', { className: 'bt-set-control', style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
          server.status !== 'connected'
            ? h(Btn, { disabled: busy, onClick: () => void toggle(server, true) }, label('连接', 'Connect'))
            : null,
          server.status === 'connected' || server.status === 'pending'
            ? h(Btn, { disabled: busy, onClick: () => void toggle(server, false) }, label('断开', 'Disconnect'))
            : null,
          h(Btn, { disabled: busy, onClick: () => void remove(server) }, confirming === server.name ? label('再点一次删除', 'Click again to delete') : label('删除', 'Delete'))))),
  status !== '' && !open ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint', role: 'status' }, status)) : null)
}

function RepositorySection() {
  const [info, setInfo] = useState(null)
  const [base, setBase] = useState(null)
  const [files, setFiles] = useState([])
  const [status, setStatus] = useState('')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setStatus('')
    try {
      const answer = await call('vcs-info')
      if (answer?.ok !== true) throw new Error(answer?.error?.message || label('读取失败', 'Could not read repository'))
      const value = answer.value || {}
      setInfo(value)
      if (value.branch) {
        const [baseAnswer, diffAnswer] = await Promise.all([call('vcs-base'), call('vcs-diff', { mode: 'working' })])
        setBase(baseAnswer?.ok === true ? baseAnswer.value?.base || null : null)
        setFiles(diffAnswer?.ok === true ? diffAnswer.value?.files || [] : [])
      } else {
        setBase(null)
        setFiles([])
      }
      setStatus('')
    } catch (failure) {
      setStatus(errorText(failure, label('读取失败', 'Could not read repository')))
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const init = async () => {
    if (!confirming) {
      setConfirming(true)
      setTimeout(() => setConfirming(false), 3000)
      return
    }
    setConfirming(false)
    setBusy(true)
    setStatus(label('初始化中…', 'Initializing…'))
    try {
      const answer = await call('vcs-init')
      if (answer?.ok !== true) throw new Error(answer?.error?.message || label('初始化失败', 'Initialize failed'))
      await load()
    } catch (failure) {
      setStatus(errorText(failure, label('初始化失败', 'Initialize failed')))
    } finally {
      setBusy(false)
    }
  }

  const fileRows = files.length === 0
    ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint' }, label('工作区没有未提交改动。', 'No working-tree changes.')))
    : files.slice(0, 30).map((file) => h('div', { key: file.file, className: 'bt-set-row' },
        h('div', { className: 'bt-set-copy' }, h('span', { style: { fontFamily: 'Consolas, monospace', fontSize: '12px' } }, file.file)),
        h('span', { className: 'bt-set-hint' }, (file.status || '') + ' +' + (file.additions || 0) + ' -' + (file.deletions || 0))))
  const body = !info || loading
    ? null
    : !info.branch
      ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint' }, status), h(Btn, { primary: true, disabled: busy, onClick: () => void init() }, confirming ? label('再点一次初始化', 'Click again to initialize') : label('初始化仓库', 'Initialize repository')))
      : fileRows
  return h(Section, { title: label('仓库', 'Repository'), action: h(Btn, { onClick: () => void load(), disabled: busy }, label('刷新', 'Refresh')) },
    h(Row, {
      label: info?.directory || label('工作目录', 'Workspace'),
      hint: loading && !info
        ? label('读取中…', 'Loading…')
        : info?.branch
          ? label('分支：', 'Branch: ') + info.branch + (base ? ' · ' + label('对比基线：', 'base: ') + (base.name || base.ref || '') : '') + (loading ? ' · ' + label('读取中…', 'Loading…') : '')
          : label('当前目录还不是 Git 仓库。', 'This folder is not a Git repository yet.'),
      stack: true,
    }),
    body,
    status !== '' && info?.branch ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint', role: 'status' }, status)) : null)
}
function JobsSection() {
  const [items, setItems] = useState([])
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    try {
      const answer = await call('job-list')
      if (answer?.ok === true) setItems(answer.value?.items || [])
      else setStatus(answer?.error?.message || label('读取失败', 'Could not load jobs'))
    } catch (failure) {
      setStatus(errorText(failure, label('读取失败', 'Could not load jobs')))
    }
  }, [])
  useEffect(() => { void load() }, [load])
  const statusLabel = (value) => ({
    running: label('运行中', 'Running'),
    completed: label('已完成', 'Completed'),
    error: label('失败', 'Error'),
    cancelled: label('已取消', 'Cancelled'),
  }[value] || value)
  const cancel = async (job) => {
    setBusy(true)
    try {
      const answer = await call('job-cancel', { id: job.id })
      if (answer?.ok !== true) throw new Error(answer?.error?.message || label('取消失败', 'Cancel failed'))
      await load()
    } catch (failure) {
      setStatus(errorText(failure, label('取消失败', 'Cancel failed')))
    } finally {
      setBusy(false)
    }
  }
  return h(Section, { title: label('后台任务', 'Background jobs'), action: h(Btn, { onClick: () => void load(), disabled: busy }, label('刷新', 'Refresh')) },
    items.length === 0
      ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint' }, label('没有后台任务。', 'No background jobs.')))
      : items.slice(0, 20).map((job) => h('div', { key: job.id, className: 'bt-set-row' },
          h('div', { className: 'bt-set-copy' },
            h('span', null, (job.kind || 'job') + (job.title ? ': ' + job.title : '')),
            h('span', { className: 'bt-set-hint' }, statusLabel(job.status) + (job.message ? ' — ' + job.message : ''))),
          job.status === 'running' ? h(Btn, { disabled: busy, onClick: () => void cancel(job) }, label('取消', 'Cancel')) : null)),
    status !== '' ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint', role: 'status' }, status)) : null)
}

function BlobImage({ id, alt }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    let alive = true
    void call('blob-read', { id }).then((answer) => {
      if (alive && answer?.ok === true && answer.value?.dataUrl) setSrc(answer.value.dataUrl)
    }).catch(() => {})
    return () => { alive = false }
  }, [id])
  return src
    ? h('img', { src, alt: alt || '', style: { width: '40px', height: '40px', objectFit: 'cover', borderRadius: '6px', border: '1px solid rgba(128,128,128,.25)', background: 'rgba(128,128,128,.12)' } })
    : h('span', { style: { width: '40px', height: '40px', display: 'inline-block', borderRadius: '6px', background: 'rgba(128,128,128,.12)' } })
}

function MediaSection() {
  const [artifacts, setArtifacts] = useState([])
  const [blobs, setBlobs] = useState([])
  const [status, setStatus] = useState('')
  const load = useCallback(async () => {
    try {
      const [artifactAnswer, blobAnswer] = await Promise.all([call('artifacts-list'), call('blobs-list', { limit: 50 })])
      setArtifacts(artifactAnswer?.ok === true ? artifactAnswer.value?.artifacts || [] : [])
      setBlobs(blobAnswer?.ok === true ? blobAnswer.value?.blobs || [] : [])
      setStatus((artifactAnswer?.ok !== true || blobAnswer?.ok !== true)
        ? (artifactAnswer?.error?.message || blobAnswer?.error?.message || label('读取失败', 'Could not load media'))
        : '')
    } catch (failure) {
      setStatus(errorText(failure, label('读取失败', 'Could not load media')))
    }
  }, [])
  useEffect(() => { void load() }, [load])
  const download = async (blob) => {
    setStatus(label('读取中…', 'Loading…'))
    try {
      const answer = await call('blob-read', { id: blob.id })
      if (answer?.ok !== true) throw new Error(answer?.error?.message || label('读取失败', 'Could not read blob'))
      const link = document.createElement('a')
      link.href = answer.value.dataUrl
      link.download = blob.name || blob.id
      document.body.append(link)
      link.click()
      link.remove()
      setStatus('')
    } catch (failure) {
      setStatus(errorText(failure, label('读取失败', 'Could not read blob')))
    }
  }
  let previews = 0
  return h(Section, { title: label('产物与媒体', 'Artifacts & media'), action: h(Btn, { onClick: () => void load() }, label('刷新', 'Refresh')) },
    h(Row, { label: label('产物', 'Artifacts') + ' · ' + artifacts.length, stack: true }),
    artifacts.length === 0
      ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint' }, label('还没有产物。', 'No artifacts yet.')))
      : artifacts.slice(0, 20).map((item) => h('div', { key: item.id, className: 'bt-set-row' },
          h('div', { className: 'bt-set-copy' },
            h('span', null, item.title || item.id),
            h('span', { className: 'bt-set-hint' }, [item.provider, item.visibility].filter(Boolean).join(' · '))),
          typeof item.url === 'string' && item.url !== ''
            ? h('a', { className: 'bt-soft bt-soft-sm', href: item.url, target: '_blank', rel: 'noopener noreferrer' }, label('打开', 'Open'))
            : null)),
    h(Row, { label: label('媒体', 'Media') + ' · ' + blobs.length, stack: true }),
    blobs.length === 0
      ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint' }, label('还没有媒体文件。', 'No media blobs yet.')))
      : blobs.slice(0, 30).map((blob) => {
          const isImage = String(blob.mime || '').startsWith('image/') && (blob.bytes || 0) <= 1048576 && previews < 12
          if (isImage) previews += 1
          return h('div', { key: blob.id, className: 'bt-set-row' },
            isImage ? h(BlobImage, { id: blob.id, alt: blob.name || '' }) : null,
            h('div', { className: 'bt-set-copy' },
              h('span', null, blob.name || blob.type || 'blob'),
              h('span', { className: 'bt-set-hint' }, [blob.mime, sizeText(blob.bytes), blob.width && blob.height ? blob.width + '×' + blob.height : ''].filter(Boolean).join(' · '))),
            h(Btn, { onClick: () => void download(blob) }, label('下载', 'Download')))
        }),
    status !== '' ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint', role: 'status' }, status)) : null)
}

function InstructionsSection() {
  const [sessionId, setSessionId] = useState('')
  const [entries, setEntries] = useState([])
  const [key, setKey] = useState('')
  const [value, setValue] = useState('')
  const [status, setStatus] = useState('')
  const load = useCallback(async () => {
    try {
      const state = await call('state')
      const bot = state?.ok === true ? (state.value?.bots ?? []).find((entry) => entry.id === state.value?.mainBotId) || state.value?.bots?.[0] : undefined
      if (!bot?.sessionId) throw new Error(label('找不到 Main Bot', 'No Main Bot found'))
      setSessionId(bot.sessionId)
      const answer = await call('session-instructions', { sessionId: bot.sessionId })
      if (answer?.ok === true) setEntries(answer.value?.entries || [])
      else setStatus(answer?.error?.message || label('读取失败', 'Could not load instruction entries'))
    } catch (failure) {
      setStatus(errorText(failure, label('读取失败', 'Could not load instruction entries')))
    }
  }, [])
  useEffect(() => { void load() }, [load])
  const save = async (event) => {
    event.preventDefault()
    if (key.trim() === '') { setStatus(label('请输入键名', 'Enter a key')); return }
    let parsed = value
    try { parsed = JSON.parse(value) } catch { /* plain text */ }
    try {
      const answer = await call('session-instruction-set', { sessionId, key: key.trim(), value: parsed })
      if (answer?.ok !== true) throw new Error(answer?.error?.message || label('保存失败', 'Save failed'))
      setKey('')
      setValue('')
      setStatus('')
      await load()
    } catch (failure) {
      setStatus(errorText(failure, label('保存失败', 'Save failed')))
    }
  }
  const remove = async (entry) => {
    try {
      const answer = await call('session-instruction-delete', { sessionId, key: entry.key })
      if (answer?.ok !== true) throw new Error(answer?.error?.message || label('删除失败', 'Delete failed'))
      await load()
    } catch (failure) {
      setStatus(errorText(failure, label('删除失败', 'Delete failed')))
    }
  }
  return h(Section, { title: label('会话指令条目', 'Session instruction entries'), action: h(Btn, { onClick: () => void load() }, label('刷新', 'Refresh')) },
    entries.length === 0
      ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint' }, label('还没有指令条目。', 'No instruction entries yet.')))
      : entries.map((entry) => h('div', { key: entry.key, className: 'bt-set-row' },
          h('div', { className: 'bt-set-copy' },
            h('span', { style: { fontFamily: 'Consolas, monospace', fontSize: '12px' } }, entry.key),
            h('span', { className: 'bt-set-hint' }, JSON.stringify(entry.value).slice(0, 140))),
          h(Btn, { onClick: () => void remove(entry) }, label('删除', 'Delete')))),
    h('form', { onSubmit: save, style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
      h('input', { className: 'bt-input', placeholder: label('键名（小写字母、数字、. _ -）', 'Key (lowercase, digits, . _ -)'), value: key, spellCheck: false, onChange: (event) => setKey(event.target.value) }),
      h('textarea', { className: 'bt-input bt-input-area', rows: 2, placeholder: label('值（JSON 或纯文本）', 'Value (JSON or plain text)'), value, spellCheck: false, onChange: (event) => setValue(event.target.value) }),
      h('div', { className: 'bt-set-row' },
        h('span', { className: 'bt-set-hint', role: 'status' }, status),
        h('button', { type: 'submit', className: 'bt-soft bt-soft-sm' }, label('保存条目', 'Save entry')))))
}

function BackupSection() {
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const inputRef = useRef(null)
  const currentSession = async () => {
    const state = await call('state')
    const bot = state?.ok === true ? (state.value?.bots ?? []).find((entry) => entry.id === state.value?.mainBotId) || state.value?.bots?.[0] : undefined
    return bot?.sessionId || ''
  }
  const exportSession = async () => {
    setBusy(true)
    setStatus(label('导出中…', 'Exporting…'))
    try {
      const sessionId = await currentSession()
      const answer = await call('session-export', { sessionId })
      if (answer?.ok !== true) throw new Error(answer?.error?.message || label('导出失败', 'Export failed'))
      const blob = new Blob([JSON.stringify(answer.value?.data ?? answer.value, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = Object.assign(document.createElement('a'), { href: url, download: 'ocbot-session-' + Date.now() + '.json' })
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      setStatus(label('已导出', 'Exported'))
    } catch (failure) {
      setStatus(errorText(failure, label('导出失败', 'Export failed')))
    } finally {
      setBusy(false)
    }
  }
  const importFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setBusy(true)
    setStatus(label('导入中…', 'Importing…'))
    try {
      const parsed = JSON.parse(await file.text())
      const answer = await call('session-import', { data: parsed })
      if (answer?.ok !== true) throw new Error(answer?.error?.message || label('导入失败', 'Import failed'))
      setStatus(label('已导入，刷新窗口…', 'Imported; reloading…'))
      setTimeout(() => location.reload(), 800)
    } catch (failure) {
      setStatus(errorText(failure, label('导入失败', 'Import failed')))
    } finally {
      setBusy(false)
    }
  }
  return h(Section, { title: label('会话备份', 'Session backup') },
    h(Row, { label: label('导出与导入', 'Export and import'), hint: label('导出当前 Main Bot 会话，或导入会话 JSON 文件。', 'Export the Main Bot conversation or import a session JSON file.'), stack: true }),
    h('div', { className: 'bt-set-row' },
      h(Btn, { disabled: busy, onClick: () => void exportSession() }, label('导出当前对话', 'Export this chat')),
      h(Btn, { disabled: busy, onClick: () => inputRef.current?.click() }, label('导入会话', 'Import session')),
      h('input', { ref: inputRef, type: 'file', accept: 'application/json,.json', style: { display: 'none' }, onChange: (event) => void importFile(event) }),
      h('span', { className: 'bt-set-hint', role: 'status' }, status)))
}

function PermissionSection() {
  const [rules, setRules] = useState([])
  const [status, setStatus] = useState('')
  const [confirming, setConfirming] = useState('')
  const load = useCallback(async () => {
    try {
      const answer = await call('permission-list')
      if (answer?.ok === true) setRules(answer.value?.rules || [])
      else setStatus(answer?.error?.message || label('读取失败', 'Could not load permission rules'))
    } catch (failure) {
      setStatus(errorText(failure, label('读取失败', 'Could not load permission rules')))
    }
  }, [])
  useEffect(() => { void load() }, [load])
  const revoke = async (rule) => {
    if (confirming !== rule.id) {
      setConfirming(rule.id)
      setTimeout(() => setConfirming((current) => (current === rule.id ? '' : current)), 3000)
      return
    }
    setConfirming('')
    try {
      const answer = await call('permission-delete', { id: rule.id })
      if (answer?.ok !== true) throw new Error(answer?.error?.message || label('撤销失败', 'Revoke failed'))
      await load()
    } catch (failure) {
      setStatus(errorText(failure, label('撤销失败', 'Revoke failed')))
    }
  }
  return h(Section, { title: label('已保存权限规则', 'Saved permission rules'), action: h(Btn, { onClick: () => void load() }, label('刷新', 'Refresh')) },
    rules.length === 0
      ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint' }, label('还没有保存的权限规则。', 'No saved permission rules yet.')))
      : rules.map((rule) => h('div', { key: rule.id, className: 'bt-set-row' },
          h('div', { className: 'bt-set-copy' }, h('span', null, (rule.action || '') + ' → ' + (rule.resource || '*'))),
          h(Btn, { onClick: () => void revoke(rule) }, confirming === rule.id ? label('再点一次撤销', 'Click again to revoke') : label('撤销', 'Revoke')))),
    status !== '' ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint', role: 'status' }, status)) : null)
}

function StartupSection() {
  const [available, setAvailable] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const [status, setStatus] = useState('')
  const load = useCallback(async () => {
    try {
      const answer = await call('autostart-get')
      if (answer?.ok === true) {
        setAvailable(answer.value?.available === true)
        setEnabled(answer.value?.enabled === true)
      }
    } catch (failure) {
      setStatus(errorText(failure, ''))
    }
  }, [])
  useEffect(() => { void load() }, [load])
  const toggle = async (next) => {
    setEnabled(next)
    try {
      const answer = await call('autostart-set', { enabled: next })
      if (answer?.ok !== true) throw new Error(answer?.error?.message || label('保存失败', 'Save failed'))
      setStatus('')
    } catch (failure) {
      setEnabled(!next)
      setStatus(errorText(failure, label('保存失败', 'Save failed')))
    }
  }
  return h(Section, { title: label('启动', 'Startup') },
    h(Row, {
      label: label('开机自启', 'Start with Windows'),
      hint: available ? '' : label('仅安装版可用', 'Only in the installed app'),
    }, h('input', { type: 'checkbox', checked: enabled, disabled: !available, 'aria-label': label('开机自启', 'Start with Windows'), onChange: (event) => void toggle(event.target.checked) })),
    status !== '' ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint', role: 'status' }, status)) : null)
}

export function CapabilitiesPage() {
  return h(Fragment, null,
    h(McpSection),
    h(RepositorySection),
    h(JobsSection),
    h(MediaSection),
    h(InstructionsSection),
    h(BackupSection),
    h(PermissionSection),
    h(StartupSection))
}
