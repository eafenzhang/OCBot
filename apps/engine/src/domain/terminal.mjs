// Interactive terminals for the bottom drawer.
//
// Bun 1.3 exposes a real PTY: `new Bun.Terminal({ cols, rows, data })` plus
// `Bun.spawn({ terminal })`. Output is kept as numbered chunks so the window can poll
// from where it left off; nothing here tries to parse ANSI, the window strips it.

import { randomUUID } from 'node:crypto'

const MAX_CHUNKS = 400
const MAX_TEXT = 256 * 1024

export function createTerminals({ log, workspace }) {
  const sessions = new Map()

  const shellOf = () => process.env.OCBOT_SHELL || 'powershell.exe'

  function open({ sessionId, cols = 100, rows = 30, shell } = {}) {
    // The PTY is Bun-only; a source run under Node has no terminal to offer.
    if (typeof Bun === 'undefined' || typeof Bun.Terminal !== 'function') {
      throw Object.assign(new Error('The interactive terminal needs the packaged engine'), { code: 'terminal/unsupported' })
    }
    const id = randomUUID()
    const cwd = workspace.root(sessionId)
    const entry = {
      id,
      title: shell || shellOf(),
      cwd,
      cols: Number.isInteger(cols) && cols > 0 ? cols : 100,
      rows: Number.isInteger(rows) && rows > 0 ? rows : 30,
      chunks: [],
      seq: 0,
      text: '',
      closed: false,
      decoder: new TextDecoder(),
    }

    let term
    try {
      term = new Bun.Terminal({
        cols: entry.cols,
        rows: entry.rows,
        data(_terminal, chunk) {
          if (entry.closed) return
          const text = entry.decoder.decode(chunk, { stream: true })
          if (text === '') return
          entry.seq += 1
          entry.chunks.push({ seq: entry.seq, text })
          if (entry.chunks.length > MAX_CHUNKS) entry.chunks.shift()
          entry.text = (entry.text + text).slice(-MAX_TEXT)
        },
      })
    } catch (error) {
      log('warn', 'terminal pty unavailable', { message: error?.message })
      return undefined
    }

    entry.term = term

    try {
      const proc = Bun.spawn({
        cmd: [entry.title],
        cwd,
        terminal: term,
      })
      entry.proc = proc
      void proc.exited.then(() => {
        entry.closed = true
      }).catch(() => { entry.closed = true })
    } catch (error) {
      log('warn', 'terminal spawn failed', { message: error?.message })
      try { term.close() } catch { /* already gone */ }
      return undefined
    }

    sessions.set(id, entry)
    log('info', 'terminal opened', { id, cwd, shell: entry.title })
    return { id, title: entry.title, cwd, cols: entry.cols, rows: entry.rows }
  }

  return {
    open,

    list() {
      return [...sessions.values()].map((entry) => ({
        id: entry.id,
        title: entry.title,
        cwd: entry.cwd,
        cols: entry.cols,
        rows: entry.rows,
        closed: entry.closed,
        seq: entry.seq,
      }))
    },

    read(id, { after = 0 } = {}) {
      const entry = sessions.get(String(id ?? ''))
      if (entry === undefined) return { chunks: [], closed: true, seq: 0 }
      const chunks = entry.chunks.filter((chunk) => chunk.seq > after)
      return { chunks, closed: entry.closed, seq: entry.seq }
    },

    input(id, data) {
      const entry = sessions.get(String(id ?? ''))
      if (entry === undefined || entry.closed) return false
      try {
        entry.term.write(String(data ?? ''))
      } catch {
        return false
      }
      return true
    },

    resize(id, cols, rows) {
      const entry = sessions.get(String(id ?? ''))
      if (entry === undefined || entry.closed) return false
      if (Number.isInteger(cols) && cols > 0) entry.cols = cols
      if (Number.isInteger(rows) && rows > 0) entry.rows = rows
      try { entry.term.resize(entry.cols, entry.rows) } catch { return false }
      return true
    },

    close(id) {
      const entry = sessions.get(String(id ?? ''))
      if (entry === undefined) return false
      entry.closed = true
      try { entry.term.close() } catch { /* already gone */ }
      try { entry.proc.kill() } catch { /* already gone */ }
      sessions.delete(entry.id)
      return true
    },

    shells() {
      return [{ id: 'powershell', name: 'PowerShell', command: 'powershell.exe' },
        { id: 'cmd', name: 'Command Prompt', command: 'cmd.exe' }]
    },
  }
}