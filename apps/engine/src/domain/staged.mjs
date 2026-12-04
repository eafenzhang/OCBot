// Files the composer has staged but not sent yet.
//
// DS Bot's contract stages bytes first and sends ids (that is how the window resumes a
// draft after a reload). opencode takes files as URIs on the prompt, so staging writes
// the bytes under the engine's data directory and the send hands over a file: URL.
// Entries are deleted once the prompt is accepted; anything older than half an hour is
// swept, because a draft that was never sent should not sit on disk forever.

import { randomUUID } from 'node:crypto'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const TTL_MS = 30 * 60 * 1000
const MAX_FILE = 16 * 1024 * 1024
const MAX_IMAGE = 20 * 1024 * 1024

// Windows rejects these characters in a name and a path separator would escape the dir.
const cleanName = (value) => String(value ?? '')
  .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
  .trim()
  .slice(0, 120)

export function createStaged({ dataDir, log }) {
  const dir = join(dataDir, 'staged')
  const entries = new Map()

  const sweep = () => {
    const now = Date.now()
    for (const [id, entry] of entries) {
      if (entry.at >= now - TTL_MS) continue
      entries.delete(id)
      void unlink(entry.path).catch(() => {})
    }
  }

  async function stage({ data, mime, fileName, limit }) {
    const bytes = Buffer.from(typeof data === 'string' ? data : '', 'base64')
    if (bytes.length === 0) return { error: 'empty' }
    if (bytes.length > limit) return { error: 'too-large' }
    sweep()
    await mkdir(dir, { recursive: true })
    const id = randomUUID()
    const name = cleanName(fileName) || 'file'
    const path = join(dir, `${id}-${name}`)
    await writeFile(path, bytes)
    const entry = { id, path, name, mime: mime || 'application/octet-stream', bytes: bytes.length, at: Date.now() }
    entries.set(id, entry)
    return { entry }
  }

  return {
    get: (id) => entries.get(String(id ?? '')),

    // The prompt attachment opencode expects: a URI it can read while the message is
    // created, plus the name the UI shows.
    promptFile(entry) {
      return { uri: pathToFileURL(entry.path).href, name: entry.name }
    },

    async release(id) {
      const entry = entries.get(String(id ?? ''))
      if (entry === undefined) return
      entries.delete(entry.id)
      await unlink(entry.path).catch(() => {})
    },

    async stageImage({ data, mediaType, name }) {
      if (!/^image\/(png|jpeg|gif|webp)$/i.test(mediaType ?? '')) return undefined
      const result = await stage({ data, mime: mediaType, fileName: name || 'image', limit: MAX_IMAGE })
      return result.entry
    },

    async stageFile({ data, mediaType, name }) {
      const result = await stage({ data, mime: mediaType, fileName: name || 'file', limit: MAX_FILE })
      return result.entry
    },

    // `file-text` asks for a staged file's text so a paste card can show its content.
    async text(id) {
      const entry = entries.get(String(id ?? ''))
      if (entry === undefined) return undefined
      if (entry.bytes > 2 * 1024 * 1024) return undefined
      try {
        return { name: entry.name, mime: entry.mime, text: await readFile(entry.path, 'utf8') }
      } catch {
        return undefined
      }
    },

    log,
  }
}