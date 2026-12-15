// Interactive terminals for the DS Bot workspace panel.
//
// Bun 1.3 exposes a real PTY: `new Bun.Terminal({ cols, rows, data })` plus
// `Bun.spawn({ terminal })`. Output is buffered as numbered chunks for catch-up reads
// and also pushed over the feed (`terminal` / `terminal-exit`) for xterm.
import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'

const MAX_CHUNKS = 400
const MAX_TEXT = 256 * 1024

const SHELLS = [
  { id: 'powershell', name: 'PowerShell', command: 'powershell.exe' },
  { id: 'cmd', name: 'Command Prompt', command: 'cmd.exe' },
]

export function createTerminals({ log, workspace, feed }) {
  const sessions = new Map()

  const resolveShell = (shell) => {
    if (typeof shell === 'string' && shell.trim() !== '') {
      const wanted = shell.trim()
      const known = SHELLS.find((entry) => entry.id === wanted || entry.command.toLowerCase() === wanted.toLowerCase() || entry.name.toLowerCase() === wanted.toLowerCase())
      if (known !== undefined) return known
      if (/^[A-Za-z0-9._\\/:-]+$/.test(wanted)) return { id: wanted, name: wanted, command: wanted }
    }
    return SHELLS[1]
  }

  const dirOf = (sessionId, root) => {
    if (typeof root === 'string' && root !== '') {
      try { if (existsSync(root) && statSync(root).isDirectory()) return root } catch { /* fall through */ }
    }
    return workspace.root(sessionId)
  }

  function open({ sessionId, cols = 100, rows = 30, shell, root } = {}) {
    // The PTY is Bun-only; a source run under Node has no terminal to offer.
    if (typeof Bun === 'undefined' || typeof Bun.Terminal !== 'function') {
      throw Object.assign(new Error('The interactive terminal needs the packaged engine'), { code: 'terminal/unsupported' })
    }
    const id = randomUUID()
    const cwd = dirOf(sessionId, root)
    const chosen = resolveShell(shell)
    const entry = {
      id,
      sessionId: typeof sessionId === 'string' ? sessionId : '',
      title: chosen.name,
      customTitle: false,
      shell: chosen.id,
      command: chosen.command,
      cwd,
      cols: Number.isInteger(cols) && cols > 0 ? cols : 100,
      rows: Number.isInteger(rows) && rows > 0 ? rows : 30,
      chunks: [],
      seq: 0,
      clearedAt: 0,
      truncated: false,
      text: '',
      startedAt: Date.now(),
      exited: false,
      exitCode: null,
      closed: false,
      decoder: new TextDecoder(),
    }

    let term
    try {
      term = new Bun.Terminal({
        cols: entry.cols,
        rows: entry.rows,
        data(_terminal, chunk) {
          if (entry.closed && entry.term === undefined) return
          const text = entry.decoder.decode(chunk, { stream: true })
          if (text === '') return
          entry.seq += 1
          entry.chunks.push({ seq: entry.seq, text })
          if (entry.chunks.length > MAX_CHUNKS) {
            entry.chunks.shift()
            entry.truncated = true
          }
          entry.text = (entry.text + text).slice(-MAX_TEXT)
          try {
            feed?.emit?.('terminal', {
              id: entry.id,
              sessionId: entry.sessionId,
              chunk: text,
              parts: [{ seq: entry.seq, text }],
            })
          } catch { /* feed is best effort */ }
        },
      })
    } catch (error) {
      log('warn', 'terminal pty unavailable', { message: error?.message })
      return undefined
    }

    entry.term = term

    try {
      const proc = Bun.spawn({
        cmd: [entry.command],
        cwd,
        terminal: term,
        env: process.env,
      })
      entry.proc = proc
      void proc.exited.then((code) => {
        entry.exited = true
        entry.exitCode = typeof code === 'number' ? code : null
        entry.closed = true
        try {
          feed?.emit?.('terminal-exit', { id: entry.id, sessionId: entry.sessionId, code: entry.exitCode, end: entry.seq })
        } catch { /* feed is best effort */ }
      }).catch(() => {
        entry.exited = true
        entry.closed = true
        try { feed?.emit?.('terminal-exit', { id: entry.id, sessionId: entry.sessionId, code: entry.exitCode, end: entry.seq }) } catch { /* ignore */ }
      })
    } catch (error) {
      log('warn', 'terminal spawn failed', { message: error?.message })
      try { term.close() } catch { /* already gone */ }
      return undefined
    }

    sessions.set(id, entry)
    log('info', 'terminal opened', { id, cwd, shell: entry.command, sessionId: entry.sessionId })
    return {
      id,
      title: entry.title,
      cwd: entry.cwd,
      sessionId: entry.sessionId,
      shell: entry.shell,
      cols: entry.cols,
      rows: entry.rows,
      pty: true,
    }
  }

  const viewOf = (entry, positions = {}) => {
    const after = Number.isInteger(positions?.[entry.id]) ? positions[entry.id] : 0
    const parts = entry.chunks.filter((chunk) => chunk.seq > after).map((chunk) => ({ seq: chunk.seq, text: chunk.text }))
    return {
      id: entry.id,
      sessionId: entry.sessionId,
      cwd: entry.cwd,
      title: entry.title,
      customTitle: entry.customTitle,
      shell: entry.shell,
      pty: true,
      cols: entry.cols,
      rows: entry.rows,
      startedAt: entry.startedAt,
      seq: entry.seq,
      end: entry.seq,
      clearedAt: entry.clearedAt,
      exited: entry.exited,
      exitCode: entry.exitCode,
      ...(after === 0 && entry.truncated ? { truncated: true, snapshot: entry.text, start: Math.max(1, entry.seq - entry.chunks.length + 1) } : { parts }),
    }
  }

  return {
    open,

    list({ sessionId, positions = {} } = {}) {
      return [...sessions.values()]
        .filter((entry) => !sessionId || !entry.sessionId || entry.sessionId === sessionId)
        .map((entry) => viewOf(entry, positions))
    },

    read(id, { after = 0 } = {}) {
      const entry = sessions.get(String(id ?? ''))
      if (entry === undefined) return { chunks: [], closed: true, seq: 0 }
      const chunks = entry.chunks.filter((chunk) => chunk.seq > after)
      return { chunks, closed: entry.closed, seq: entry.seq, exited: entry.exited, exitCode: entry.exitCode }
    },

    input(id, data) {
      const entry = sessions.get(String(id ?? ''))
      if (entry === undefined || entry.exited || entry.closed) return false
      try {
        entry.term.write(String(data ?? ''))
      } catch {
        return false
      }
      return true
    },

    resize(id, cols, rows) {
      const entry = sessions.get(String(id ?? ''))
      if (entry === undefined || entry.exited) return false
      if (Number.isInteger(cols) && cols > 0) entry.cols = cols
      if (Number.isInteger(rows) && rows > 0) entry.rows = rows
      try { entry.term.resize(entry.cols, entry.rows) } catch { return false }
      return true
    },

    rename(id, title) {
      const entry = sessions.get(String(id ?? ''))
      if (entry === undefined) return undefined
      const next = String(title ?? '').trim().slice(0, 64)
      if (next === '') return undefined
      entry.title = next
      entry.customTitle = true
      return { title: entry.title }
    },

    clear(id) {
      const entry = sessions.get(String(id ?? ''))
      if (entry === undefined) return undefined
      entry.chunks = []
      entry.text = ''
      entry.truncated = false
      entry.clearedAt = entry.seq
      return { clearedAt: entry.clearedAt, end: entry.seq }
    },

    close(id) {
      const entry = sessions.get(String(id ?? ''))
      if (entry === undefined) return false
      entry.closed = true
      sessions.delete(entry.id)
      try { entry.term.close() } catch { /* already gone */ }
      try { entry.proc.kill() } catch { /* already gone */ }
      return true
    },

    shells() {
      return SHELLS
    },
  }
}
