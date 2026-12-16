// The workspace the right panel browses: the Bot's own directory, listed and read.
//
// DS Bot's Files tab asks the host for a tree and for file bodies. opencode does not
// expose a file API the panel can use, so this module answers directly from the
// filesystem, inside the Bot's workspace only: a relative path is resolved and then
// checked to stay under the root, so `../` cannot escape it.

import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { statSync } from 'node:fs'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import { homedir } from 'node:os'

const MAX_ENTRIES = 2000
const PAGE_ENTRIES = 400

const statSyncCheck = (directory) => {
  try {
    return statSync(directory).isDirectory()
  } catch {
    return false
  }
}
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

const IMAGE_MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.bmp': 'image/bmp',
}
const DOWNLOAD_MIME = {
  ...IMAGE_MIME, '.pdf': 'application/pdf', '.zip': 'application/zip', '.json': 'application/json',
  '.txt': 'text/plain', '.md': 'text/markdown', '.html': 'text/html', '.csv': 'text/csv',
}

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

    async list({ sessionId, path = '', includeHidden = false, offset = 0, root: requestedRoot } = {}) {
      let root = rootFor(sessionId)
      if (typeof requestedRoot === 'string' && requestedRoot !== '') {
        try { if (statSyncCheck(requestedRoot)) root = resolve(requestedRoot) } catch { /* keep session root */ }
      }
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
      const start = Number.isInteger(offset) && offset > 0 ? offset : 0
      const page = rows.slice(start, start + PAGE_ENTRIES)
      return {
        root,
        rootName: nameOf(posix(root)),
        roots: [{ path: root, name: nameOf(posix(root)), primary: true }],
        entries: page,
        offset: start,
        total,
        ...(total > start + page.length ? { truncated: true } : {}),
      }
    },

    async read({ sessionId, path = '', offset = 0, byteLimit, root: requestedRoot } = {}) {
      let root = rootFor(sessionId)
      if (typeof requestedRoot === 'string' && requestedRoot !== '') {
        try { if (statSyncCheck(requestedRoot)) root = resolve(requestedRoot) } catch { /* keep session root */ }
      }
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
      if (!info.isFile()) return { kind: 'binary', path: shown, name: nameOf(shown), root }

      const ext = extname(target).toLowerCase()
      const mime = MIME[ext] ?? 'text/plain'
      const base = { path: shown, name: nameOf(shown), size: info.size, mime, root }

      if (IMAGE.has(ext) || SVG.has(ext)) {
        if (info.size > MAX_IMAGE) return { ...base, kind: 'oversized' }
        const bytes = await readFile(target)
        return { ...base, kind: SVG.has(ext) ? 'svg' : 'image', base64: bytes.toString('base64') }
      }
      if (BINARY.has(ext)) return { ...base, kind: 'binary' }
      if (info.size > MAX_TEXT * 4) return { ...base, kind: 'oversized' }

      let buffer
      try {
        buffer = await readFile(target)
      } catch {
        return { ...base, kind: 'binary' }
      }
      if (buffer.subarray(0, Math.min(buffer.length, 8192)).includes(0)) return { ...base, kind: 'binary' }
      const wantOffset = Number.isInteger(offset) && offset > 0 ? offset : 0
      const wantLimit = Number.isInteger(byteLimit) && byteLimit > 0 ? byteLimit : undefined
      const end = wantLimit === undefined ? buffer.length : Math.min(buffer.length, wantOffset + wantLimit)
      let text = buffer.subarray(wantOffset, end).toString('utf8')
      // Avoid ending mid-UTF-8 character when chunking.
      if (end < buffer.length) {
        const last = buffer[end - 1]
        if (last >= 0xc0) text = text.slice(0, -1)
      }
      const kind = MARKDOWN.has(ext) ? 'markdown' : HTML.has(ext) ? 'html' : TABLE.has(ext) ? 'table' : 'text'
      const hasMore = end < buffer.length
      return {
        ...base,
        kind,
        text,
        offset: wantOffset,
        ...(wantLimit === undefined ? {} : { nextOffset: end, hasMore, totalBytes: buffer.length }),
        ...(buffer.length > MAX_TEXT ? { truncated: hasMore } : {}),
      }
    },

    // Resolve a file path the chat references (markdown images) and return it as bytes.
    // Only paths inside the session's workspace are readable.
    async image({ sessionId, path = '' } = {}) {
      const root = rootFor(sessionId)
      let raw = String(path ?? '').trim()
      if (raw === '') return { error: 'No image named' }
      try { if (raw.startsWith('file:')) raw = decodeURIComponent(new URL(raw).pathname.replace(/^\/([A-Za-z]:)/, '$1')) } catch { /* keep raw */ }
      const target = inside(root, raw.startsWith('/') || /^[A-Za-z]:/.test(raw) ? relative(root, raw) : raw)
      if (target === undefined) return { error: 'This image is outside the workspace' }
      const info = await stat(target).catch(() => undefined)
      if (info?.isFile() !== true) return { error: 'This image is no longer there' }
      const ext = extname(target).toLowerCase()
      const mime = IMAGE_MIME[ext]
      if (mime === undefined) return { error: 'This is not an image OC Bot can show' }
      if (info.size > MAX_IMAGE) return { error: 'This image is too large to show' }
      const bytes = await readFile(target)
      return { mime, bytes: bytes.toString('base64'), size: info.size, path: posix(relative(root, target)) }
    },

    // A workspace file for download cards: bytes plus the metadata the card shows.
    async download({ sessionId, path = '' } = {}) {
      const root = rootFor(sessionId)
      const target = inside(root, path)
      if (target === undefined) return { error: 'This file is outside the workspace' }
      const info = await stat(target).catch(() => undefined)
      if (info?.isFile() !== true) return { error: 'This file is no longer there' }
      if (info.size > 32 * 1024 * 1024) return { error: 'This file is too large to download' }
      const bytes = await readFile(target)
      const ext = extname(target).toLowerCase()
      return { name: nameOf(posix(target)), mime: DOWNLOAD_MIME[ext] ?? 'application/octet-stream', size: info.size, bytes }
    },

    // Write UTF-8 text inside the session workspace (parent folders created, overwrite allowed).
    async write({ sessionId, path = '', text = '', root: requestedRoot } = {}) {
      let root = rootFor(sessionId)
      if (typeof requestedRoot === 'string' && requestedRoot !== '') {
        try { if (statSyncCheck(requestedRoot)) root = resolve(requestedRoot) } catch { /* keep session root */ }
      }
      const target = inside(root, path)
      if (target === undefined) return { error: 'This path is outside the workspace' }
      if (typeof text !== 'string') return { error: 'File content must be text' }
      const bytes = Buffer.from(text, 'utf8')
      if (bytes.length > 4 * 1024 * 1024) return { error: 'This file is too large to save' }
      const info = await stat(target).catch(() => undefined)
      if (info?.isDirectory() === true) return { error: 'This is a folder, not a file' }
      try {
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, bytes)
      } catch (error) {
        log('warn', 'workspace write failed', { message: error?.message })
        return { error: 'Could not save this file' }
      }
      return { path: posix(relative(root, target)), name: nameOf(posix(target)), size: bytes.length, root }
    },

    // Match workspace paths by name or relative path, without walking dependency folders.
    async find({ sessionId, query = '', type, limit = 100, root: requestedRoot } = {}) {
      let root = rootFor(sessionId)
      if (typeof requestedRoot === 'string' && requestedRoot !== '') {
        try { if (statSyncCheck(requestedRoot)) root = resolve(requestedRoot) } catch { /* keep session root */ }
      }
      const needle = String(query ?? '').trim().toLowerCase()
      const wantType = type === 'file' || type === 'directory' ? type : undefined
      const cap = Math.min(500, Math.max(1, Number.isInteger(limit) ? limit : 100))
      const results = []
      let visited = 0
      let truncated = false
      const walk = async (directory) => {
        if (results.length >= cap || visited >= 50_000) { truncated = true; return }
        let entries
        try { entries = await readdir(directory, { withFileTypes: true }) } catch { return }
        for (const entry of entries) {
          visited += 1
          if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.DS_Store') continue
          const full = join(directory, entry.name)
          const rel = posix(relative(root, full))
          const kind = entry.isDirectory() ? 'directory' : 'file'
          if ((needle === '' || rel.toLowerCase().includes(needle)) && (wantType === undefined || wantType === kind)) {
            results.push({ path: rel, type: kind })
            if (results.length >= cap) { truncated = true; return }
          }
          if (entry.isDirectory()) await walk(full)
          if (results.length >= cap || visited >= 50_000) { truncated = true; return }
        }
      }
      await walk(resolve(root))
      return { root: resolve(root), entries: results, truncated }
    },

    async mkdir({ sessionId, path = '', name = '' } = {}) {
      const root = rootFor(sessionId)
      const clean = String(name ?? '').trim()
      if (clean === '' || /[\\/:*?"<>|]/.test(clean) || clean === '.' || clean === '..') return { error: 'Enter a folder name' }
      const parent = inside(root, path)
      if (parent === undefined) return { error: 'This path is outside the workspace' }
      const target = inside(root, posix(relative(root, join(parent, clean))))
      if (target === undefined) return { error: 'Enter a folder name' }
      const { mkdir } = await import('node:fs/promises')
      await mkdir(target, { recursive: true })
      return { path: target }
    },

    // List a directory anywhere on the machine (folder picker); the user chooses the
    // path explicitly, so this is not restricted to the workspace like reads are.
    async listAbsolute(dir, { includeHidden = false } = {}) {
      const root = resolve(String(dir ?? '') || homedir())
      const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
      return {
        path: root,
        parent: dirname(root),
        folders: entries
          .filter((entry) => entry.isDirectory() && (includeHidden || !entry.name.startsWith('.')))
          .slice(0, 200)
          .map((entry) => ({ name: entry.name, path: join(root, entry.name) })),
      }
    },

    // Recursive name/content search for the workspace panel. Bounded so huge repos do
    // not freeze the engine; returns one complete batch.
    async search({ sessionId, query = '', root: requestedRoot, includeHidden = false, respectGitignore = true } = {}) {
      let root = rootFor(sessionId)
      if (typeof requestedRoot === 'string' && requestedRoot !== '') {
        try { if (statSyncCheck(requestedRoot)) root = resolve(requestedRoot) } catch { /* keep */ }
      }
      const needle = String(query ?? '').trim().toLowerCase()
      if (needle === '') return { entries: [], done: true, incomplete: false, incompleteReasons: [] }
      const skipDirs = new Set(['node_modules', '.git', 'dist', 'target', '.next', '.cache'])
      const entries = []
      let scanned = 0
      const MAX_SCAN = 4000
      const MAX_RESULTS = 200
      const stack = ['']
      while (stack.length > 0 && scanned < MAX_SCAN && entries.length < MAX_RESULTS) {
        const dir = stack.pop()
        const target = dir === '' ? root : join(root, dir)
        let items
        try { items = await readdir(target, { withFileTypes: true }) } catch { continue }
        for (const item of items) {
          if (entries.length >= MAX_RESULTS || scanned >= MAX_SCAN) break
          if (item.name.startsWith('.') && (!includeHidden || respectGitignore)) continue
          const rel = dir === '' ? item.name : dir + '/' + item.name
          if (item.isDirectory()) {
            if (item.name === 'node_modules' || (respectGitignore && skipDirs.has(item.name))) continue
            if (item.name.toLowerCase().includes(needle)) {
              entries.push({ kind: 'dir', path: rel, name: item.name })
              if (entries.length >= MAX_RESULTS) break
            }
            stack.push(rel)
            continue
          }
          if (!item.isFile()) continue
          scanned += 1
          if (item.name.toLowerCase().includes(needle)) {
            entries.push({ kind: 'file', path: rel, name: item.name })
            continue
          }
          const ext = extname(item.name).toLowerCase()
          if (BINARY.has(ext) || IMAGE.has(ext)) continue
          try {
            const info = await stat(join(target, item.name))
            if (info.size > 512 * 1024) continue
            const text = await readFile(join(target, item.name), 'utf8')
            if (text.toLowerCase().includes(needle)) entries.push({ kind: 'file', path: rel, name: item.name })
          } catch { /* unreadable file */ }
        }
      }
      return {
        entries,
        done: true,
        incomplete: scanned >= MAX_SCAN || entries.length >= MAX_RESULTS,
        ...(scanned >= MAX_SCAN || entries.length >= MAX_RESULTS ? { truncated: true, incompleteReasons: ['limit'] } : { incompleteReasons: [] }),
      }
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