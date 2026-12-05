// The workspace the right panel browses: the Bot's own directory, listed and read.
//
// DS Bot's Files tab asks the host for a tree and for file bodies. opencode does not
// expose a file API the panel can use, so this module answers directly from the
// filesystem, inside the Bot's workspace only: a relative path is resolved and then
// checked to stay under the root, so `../` cannot escape it.

import { readFile, readdir, stat } from 'node:fs/promises'
import { extname, join, relative, resolve, sep } from 'node:path'

const MAX_ENTRIES = 2000
const MAX_TEXT = 1.5 * 1024 * 1024
const MAX_IMAGE = 8 * 1024 * 1024

const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])
const MARKDOWN = new Set(['.md', '.markdown', '.mdx'])
const HTML = new Set(['.html', '.htm'])
const TABLE = new Set(['.csv', '.tsv'])
const SVG = new Set(['.svg'])
const BINARY = new Set(['.zip', '.gz', '.tar', '.7z', '.exe', '.dll', '.pdf', '.woff', '.woff2', '.ttf', '.otf', '.ico', '.mp4', '.mov', '.mp3', '.wav', '.sqlite', '.db'])

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.md': 'text/markdown', '.html': 'text/html',
  '.csv': 'text/csv', '.pdf': 'application/pdf',
}

const posix = (value) => value.split(sep).join('/')
const nameOf = (value) => value.slice(value.lastIndexOf('/') + 1)

export function createWorkspace({ team, log }) {
  let watches = 0

  function rootFor(sessionId) {
    const id = typeof sessionId === 'string' ? sessionId : ''
    const bot = team.state.bots.find((entry) => (
      entry.sessionId === id || (Array.isArray(entry.parts) && entry.parts.includes(id))
    ))
    return bot?.workspace || team.main()?.workspace || process.env.OCBOT_WORKSPACE || process.cwd()
  }

  // Resolve a relative path inside the root, or refuse it.
  function inside(root, relativePath) {
    const clean = posix(String(relativePath ?? '')).replace(/^\/+/, '')
    const target = resolve(root, clean)
    const rootPath = resolve(root)
    if (target !== rootPath && !target.startsWith(rootPath + sep)) return undefined
    return target
  }

  return {
    root: (sessionId) => rootFor(sessionId),

    async list({ sessionId, path = '', includeHidden = false } = {}) {
      const root = rootFor(sessionId)
      const target = inside(root, path)
      if (target === undefined) return { root, rootName: nameOf(posix(root)), entries: [], total: 0, missing: true }
      let entries
      try {
        entries = await readdir(target, { withFileTypes: true })
      } catch {
        return { root, rootName: nameOf(posix(root)), entries: [], total: 0, missing: true }
      }

      const base = posix(relative(root, target))
      const rows = []
      for (const entry of entries) {
        if (!includeHidden && entry.name.startsWith('.')) continue
        if (entry.name === 'node_modules') continue
        const child = base === '' ? entry.name : base + '/' + entry.name
        if (entry.isDirectory()) {
          rows.push({ path: child, name: entry.name, kind: 'dir' })
          continue
        }
        if (!entry.isFile()) continue
        let size
        try { size = (await stat(join(target, entry.name))).size } catch { size = undefined }
        rows.push({ path: child, name: entry.name, kind: 'file', ...(size === undefined ? {} : { size }) })
      }

      rows.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
      })
      const total = rows.length
      const page = rows.slice(0, MAX_ENTRIES)
      return {
        root,
        rootName: nameOf(posix(root)),
        roots: [{ path: root, name: nameOf(posix(root)), primary: true }],
        entries: page,
        total,
        ...(total > page.length ? { truncated: true } : {}),
      }
    },

    async read({ sessionId, path = '' } = {}) {
      const root = rootFor(sessionId)
      const target = inside(root, path)
      if (target === undefined) return { kind: 'error', message: 'This path is outside the workspace' }
      let info
      try {
        info = await stat(target)
      } catch {
        return { kind: 'error', message: 'This file is no longer there' }
      }
      const shown = posix(relative(root, target))
      if (info.isDirectory()) return { kind: 'dir', path: shown, root }
      if (!info.isFile()) return { kind: 'binary', path: shown, name: nameOf(shown) }

      const ext = extname(target).toLowerCase()
      const mime = MIME[ext] ?? 'text/plain'
      const base = { path: shown, name: nameOf(shown), size: info.size, mime }

      if (IMAGE.has(ext) || SVG.has(ext)) {
        if (info.size > MAX_IMAGE) return { ...base, kind: 'oversized' }
        const bytes = await readFile(target)
        return { ...base, kind: SVG.has(ext) ? 'svg' : 'image', base64: bytes.toString('base64') }
      }
      if (BINARY.has(ext)) return { ...base, kind: 'binary' }
      if (info.size > MAX_TEXT) return { ...base, kind: 'oversized' }

      let text
      try {
        text = await readFile(target, 'utf8')
      } catch {
        return { ...base, kind: 'binary' }
      }
      if (text.includes('\u0000')) return { ...base, kind: 'binary' }
      const kind = MARKDOWN.has(ext) ? 'markdown' : HTML.has(ext) ? 'html' : TABLE.has(ext) ? 'table' : 'text'
      return { ...base, kind, text, ...(info.size > MAX_TEXT ? { truncated: true } : {}) }
    },

    watch() {
      watches += 1
      // The tree re-lists on demand; a watcher would need a push channel the panel does
      // not have yet. Answer with an id so its lifecycle calls stay balanced.
      return { watchId: 'watch-' + watches, recursive: false }
    },

    unwatch() {
      return true
    },
  }
}