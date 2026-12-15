// Background pictures for the appearance page: bytes are kept once under the hash of
// their content, so the same picture picked twice costs one file.
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const MAX_BYTES = 12 * 1024 * 1024
const ID = /^[0-9a-f]{64}$/
const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }
const ascii = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to))

export function pictureType(bytes) {
  if (bytes.length >= 8 && ascii(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(ascii(bytes, 0, 6))) return 'image/gif'
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp'
  return undefined
}

export function createBackgrounds({ dataDir, log }) {
  const root = join(dataDir, 'backgrounds')

  async function add(image) {
    const match = /^data:[^;,]*;base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(image ?? ''))
    if (match === null) return { error: 'Pick a PNG, JPEG, WebP or GIF picture' }
    const bytes = Buffer.from(match[1], 'base64')
    if (bytes.length === 0) return { error: 'Pick a PNG, JPEG, WebP or GIF picture' }
    if (bytes.length > MAX_BYTES) return { error: `The picture is too large: the limit is ${MAX_BYTES / 1024 / 1024} MB` }
    const mime = pictureType(bytes)
    if (mime === undefined) return { error: 'Pick a PNG, JPEG, WebP or GIF picture' }
    const id = createHash('sha256').update(bytes).digest('hex')
    const path = join(root, `${id}.${EXTENSIONS[mime]}`)
    await mkdir(root, { recursive: true })
    if (await stat(path).then(() => true, () => false)) {
      const now = new Date()
      await utimes(path, now, now)
    } else {
      const temp = `${path}.${process.pid}.${randomUUID()}.tmp`
      await writeFile(temp, bytes)
      const { rename } = await import('node:fs/promises')
      await rename(temp, path).catch(async () => {
        await writeFile(path, bytes)
        const { unlink } = await import('node:fs/promises')
        await unlink(temp).catch(() => {})
      })
    }
    log('info', 'background picture saved', { id, bytes: bytes.length, mime })
    return { id, mime, bytes: bytes.length }
  }

  async function fileOf(id) {
    if (!ID.test(String(id ?? ''))) return undefined
    const names = await readdir(root).catch(() => [])
    const name = names.find((entry) => entry.startsWith(id + '.') && /\.(png|jpg|webp|gif)$/.test(entry))
    return name === undefined ? undefined : join(root, name)
  }

  async function read(id) {
    const path = await fileOf(id)
    if (path === undefined) return null
    const bytes = await readFile(path).catch(() => undefined)
    if (bytes === undefined) return null
    const ext = path.slice(path.lastIndexOf('.') + 1)
    const mime = Object.entries(EXTENSIONS).find(([, known]) => known === ext)?.[0] ?? 'application/octet-stream'
    return { id: String(id), mime, image: `data:${mime};base64,${bytes.toString('base64')}` }
  }

  return { add, read }
}
