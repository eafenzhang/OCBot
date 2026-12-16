// The avatar library: photos the user imported once, kept in the data folder and
// stored by the hash of their bytes. State carries the image inline, so no ref cache
// round trip is needed; the avatar endpoint still answers direct ref lookups.

import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }
const HASH = /^[0-9a-f]{64}$/
const MAX_PHOTOS = 500
const MAX_LISTED = 48
const MAX_IMAGE_BYTES = 2 * 1024 * 1024
const DATA_URL = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/

const isImage = (mime, bytes) => {
  if (mime === 'image/png') return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  if (mime === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  if (mime === 'image/gif') return bytes.length >= 6 && bytes.subarray(0, 4).toString('ascii') === 'GIF8'
  if (mime === 'image/webp') return bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  return false
}

export function createAvatars({ dataDir, team, log }) {
  const root = join(dataDir, 'avatars')
  const files = join(root, 'files')
  const indexPath = join(root, 'index.json')
  let queue = Promise.resolve()

  const serial = (task) => {
    const run = queue.then(task, task)
    queue = run.then(() => {}, () => {})
    return run
  }

  async function readIndex() {
    try {
      const parsed = JSON.parse(await readFile(indexPath, 'utf8'))
      const items = Array.isArray(parsed?.items) ? parsed.items : []
      return items
        .filter((entry) => typeof entry?.id === 'string' && HASH.test(entry.id) && EXTENSIONS[entry.mime] !== undefined)
        .map((entry) => ({
          id: entry.id,
          name: String(entry.name ?? '').slice(0, 120),
          mime: entry.mime,
          bytes: Number(entry.bytes) || 0,
          createdAt: Number(entry.createdAt) || 0,
        }))
    } catch {
      return []
    }
  }

  async function writeIndex(items) {
    await mkdir(root, { recursive: true })
    const temp = indexPath + '.' + process.pid + '.' + randomBytes(4).toString('hex') + '.tmp'
    await writeFile(temp, JSON.stringify({ version: 1, items }, null, 2), 'utf8')
    await rename(temp, indexPath)
  }

  const fileOf = (entry) => join(files, entry.id + '.' + EXTENSIONS[entry.mime])

  async function writeImage(entry, bytes) {
    await mkdir(files, { recursive: true })
    const path = fileOf(entry)
    const temp = path + '.' + process.pid + '.' + randomBytes(4).toString('hex') + '.tmp'
    await writeFile(temp, bytes)
    await rename(temp, path)
  }

  async function readImages(entries) {
    const images = []
    for (const entry of entries) {
      const bytes = await readFile(fileOf(entry)).catch(() => undefined)
      images.push(bytes === undefined ? undefined : 'data:' + entry.mime + ';base64,' + bytes.toString('base64'))
    }
    return images
  }

  return {
    async libraryView({ offset = 0, limit = MAX_LISTED } = {}) {
      const index = await readIndex()
      const ordered = [...index].sort((a, b) => b.createdAt - a.createdAt)
      const start = Math.max(0, Math.floor(Number(offset)) || 0)
      const count = Math.min(MAX_LISTED, Math.max(1, Math.floor(Number(limit)) || MAX_LISTED))
      const page = ordered.slice(start, start + count)
      const images = await readImages(page)
      const items = page.flatMap((entry, at) => (images[at] === undefined ? [] : [{ ...entry, image: images[at] }]))
      return { items, total: ordered.length, next: start + page.length }
    },

    importPhotos(items) {
      return serial(async () => {
        const index = await readIndex()
        const result = { imported: [], duplicates: [], failed: [] }
        for (const item of Array.isArray(items) ? items : []) {
          const name = String(item?.name ?? '').trim().slice(0, 120)
          try {
            const match = DATA_URL.exec(String(item?.image ?? ''))
            if (match === null) throw new Error('Choose a PNG, JPEG, WebP, or GIF image')
            const mime = match[1]
            const bytes = Buffer.from(match[2], 'base64')
            if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) throw new Error('Choose an image smaller than 2 MB')
            if (!isImage(mime, bytes)) throw new Error('This is not a valid image')
            const id = createHash('sha256').update(bytes).digest('hex')
            const known = index.find((entry) => entry.id === id)
            if (known !== undefined) {
              const there = await stat(fileOf(known)).then(() => true, () => false)
              if (!there) await writeImage(known, bytes)
              result.duplicates.push({ id: known.id, name: known.name })
              continue
            }
            if (index.length >= MAX_PHOTOS) throw new Error('The avatar library holds at most ' + MAX_PHOTOS + ' photos.')
            const entry = { id, name: name || 'photo', mime, bytes: bytes.length, createdAt: Date.now() }
            await writeImage(entry, bytes)
            await writeIndex([...index, entry])
            index.push(entry)
            result.imported.push(entry)
          } catch (error) {
            result.failed.push({ name, message: error?.message ?? String(error) })
          }
        }
        return result
      })
    },

    deletePhoto(id) {
      return serial(async () => {
        const index = await readIndex()
        const entry = index.find((item) => item.id === id)
        if (entry === undefined) return false
        await writeIndex(index.filter((item) => item.id !== id))
        await rm(fileOf(entry), { force: true }).catch((error) => log('warn', 'avatar delete failed', { message: error?.message }))
        return true
      })
    },

    imageFor(body = {}) {
      const bot = typeof body.botId === 'string' ? team.bot(body.botId) : undefined
      const room = typeof body.roomId === 'string'
        ? team.state.rooms.find((entry) => entry.id === body.roomId || entry.sessionId === body.roomId)
        : undefined
      const owner = bot ?? room
      if (typeof owner?.avatar?.image === 'string' && owner.avatar.image !== '') {
        return { image: owner.avatar.image, ref: typeof owner.avatar.imageRef === 'string' ? owner.avatar.imageRef : String(body.ref ?? '') }
      }
      return { image: null }
    },
  }
}
