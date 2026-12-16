// Update checks for the window: reads the release manifest, compares versions and
// verifies its Ed25519 signature when one is configured.
//
// The launcher stages a verified zip on its own; this endpoint exists so the About page
// can tell the user a new version is out without them running anything.

import { createPublicKey, verify } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const DEFAULT_UPDATE_URL = 'https://github.com/eafenzhang/OCBot/releases/latest/download/manifest.json'

const parseVersion = (value) => String(value ?? '')
  .split('.')
  .map((part) => Number.parseInt(part, 10) || 0)

const newer = (remote, local) => {
  const a = parseVersion(remote)
  const b = parseVersion(local)
  const size = Math.max(a.length, b.length)
  while (a.length < size) a.push(0)
  while (b.length < size) b.push(0)
  for (let i = 0; i < size; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i]
  }
  return false
}

async function readSettings(dataDir) {
  try {
    return JSON.parse(await readFile(join(dataDir, 'settings.json'), 'utf8'))
  } catch {
    return {}
  }
}

// http(s) through fetch, file:// through the filesystem: a local manifest is how the
// update path is tested without hosting anything.
async function readText(url) {
  if (url.startsWith('file:')) return readFile(new URL(url), 'utf8')
  const response = await fetch(url, { headers: { accept: 'application/json' } })
  if (!response.ok) throw new Error('manifest HTTP ' + response.status)
  return response.text()
}

export function createUpdate({ dataDir, log, version }) {
  const current = String(version ?? '0.1.3')
  const settingsPath = join(dataDir, 'settings.json')

  // Only the two keys this feature owns; the rest of the file is written back untouched.
  const ALLOWED = ['updateUrl', 'updatePublicKey']

  return {
    async settings() {
      const stored = await readSettings(dataDir)
      const view = {}
      for (const key of ALLOWED) view[key] = typeof stored[key] === 'string' ? stored[key] : ''
      if (view.updateUrl === '') view.updateUrl = DEFAULT_UPDATE_URL
      return view
    },

    async saveSettings(patch) {
      const stored = await readSettings(dataDir)
      for (const key of ALLOWED) {
        if (typeof patch?.[key] !== 'string') continue
        const value = patch[key].trim()
        if (value === '' || (key === 'updateUrl' && value === DEFAULT_UPDATE_URL)) delete stored[key]
        else stored[key] = value
      }
      await writeFile(settingsPath, JSON.stringify(stored, null, 2) + '\n', 'utf8')
      log('info', 'settings saved', { keys: ALLOWED.filter((key) => typeof patch?.[key] === 'string') })
      return this.settings()
    },

    async check() {
      const settings = await readSettings(dataDir)
      const url = process.env.OCBOT_UPDATE_URL || settings.updateUrl || DEFAULT_UPDATE_URL
      if (url === '') return { available: false, current, enabled: false, reason: 'no updateUrl configured' }

      let manifest
      try {
        manifest = JSON.parse((await readText(url)).replace(/^\uFEFF/, ''))
      } catch (error) {
        log('warn', 'update manifest read failed', { message: error?.message })
        return { available: false, current, enabled: true, reason: 'manifest unavailable' }
      }

      const latest = String(manifest.version ?? '')
      const payload = JSON.stringify({ version: latest, url: String(manifest.url ?? ''), sha256: String(manifest.sha256 ?? '') })
      let verified
      const publicKeyText = process.env.OCBOT_UPDATE_PUBKEY || settings.updatePublicKey || ''
      if (typeof manifest.signature === 'string' && publicKeyText !== '') {
        try {
          const key = createPublicKey({ key: Buffer.from(publicKeyText, 'base64'), format: 'der', type: 'spki' })
          verified = verify(null, Buffer.from(payload), key, Buffer.from(manifest.signature, 'base64'))
        } catch (error) {
          verified = false
          log('warn', 'update signature check failed', { message: error?.message })
        }
        if (verified !== true) {
          return { available: false, current, enabled: true, latest, reason: 'signature invalid' }
        }
      }

      return {
        available: newer(latest, current),
        current,
        enabled: true,
        latest,
        url: typeof manifest.url === 'string' ? manifest.url : '',
        notesUrl: typeof manifest.notesUrl === 'string' ? manifest.notesUrl : '',
        ...(verified === undefined ? {} : { verified }),
      }
    },
  }
}