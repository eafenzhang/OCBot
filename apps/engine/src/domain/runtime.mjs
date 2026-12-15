// Detects and, when absent, installs the opencode runtime the engine drives.
//
// The standalone program carries its own engine and UI but not the 280 MB opencode CLI.
// A machine that already has OpenCode Rune (or an opencode CLI on PATH) is used as is;
// otherwise the runtime is downloaded from the release channel into
// <dataDir>/runtime/opencode-cli.exe, verified, extracted and smoke-tested once.

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises'
import { delimiter, dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

// Official Rune dev release: resolves to the latest windows-x64 portable zip, which
// contains opencode-cli.exe and opencode-cli.version at its root.
export const DEFAULT_RUNTIME_URL = 'https://anoma.ly/release/opencode/desktop-rune/dev/windows-x64'
const DOWNLOAD_TIMEOUT_MS = 8 * 60 * 60 * 1000

export const runtimeDir = (dataDir) => join(dataDir, 'runtime')
export const runtimeBinary = (dataDir) => join(runtimeDir(dataDir), 'opencode-cli.exe')
export const runtimeStatusPath = (dataDir) => join(dataDir, 'runtime-status.json')

export function readRuntimeStatus(dataDir) {
  if (!dataDir) return undefined
  try {
    const parsed = JSON.parse(readFileSync(runtimeStatusPath(dataDir), 'utf8'))
    return parsed !== null && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

export function writeRuntimeStatus(dataDir, status, log) {
  if (!dataDir) return undefined
  const value = { ...status, t: Date.now() }
  try {
    mkdirSync(dataDir, { recursive: true })
    const file = runtimeStatusPath(dataDir)
    const tmp = file + '.' + process.pid + '.tmp'
    writeFileSync(tmp, JSON.stringify(value), 'utf8')
    renameSync(tmp, file)
  } catch { /* status is only a UI hint */ }
  if (log && status.state !== 'downloading') {
    try { log('info', 'runtime status', { state: status.state, message: status.message }) } catch { /* ignore */ }
  }
  return value
}

function settingsOf(dataDir) {
  try {
    const parsed = JSON.parse(readFileSync(join(dataDir, 'settings.json'), 'utf8'))
    return parsed !== null && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

// Every place a runtime may already live, in priority order. Exported for the launcher
// so both sides agree on what "runtime installed" means.
export function candidateBinaries(dataDir) {
  const list = []
  if (process.env.OCBOT_OPENCODE_BIN) list.push(process.env.OCBOT_OPENCODE_BIN)
  const appDir = dirname(process.execPath)
  list.push(join(appDir, 'opencode-cli.exe'))
  list.push(join(appDir, 'resources', 'opencode', 'opencode-cli.exe'))
  if (dataDir) list.push(runtimeBinary(dataDir))
  if (process.env.LOCALAPPDATA) {
    list.push(join(process.env.LOCALAPPDATA, 'Programs', 'OpenCode Rune', 'opencode-cli.exe'))
    list.push(join(process.env.LOCALAPPDATA, 'Programs', 'opencode', 'opencode-cli.exe'))
    list.push(join(process.env.LOCALAPPDATA, 'Programs', 'opencode', 'opencode.exe'))
    list.push(join(process.env.LOCALAPPDATA, 'opencode', 'opencode-cli.exe'))
    list.push(join(process.env.LOCALAPPDATA, 'opencode', 'opencode.exe'))
  }
  if (process.env.APPDATA) {
    const root = join(process.env.APPDATA, 'rune-opencode', 'cli')
    if (existsSync(root)) {
      try {
        const versions = readdirSync(root, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
          .sort()
          .reverse()
        for (const version of versions) list.push(join(root, version, 'opencode-cli.exe'))
      } catch { /* unreadable cli folder */ }
    }
  }
  if (process.env.ProgramFiles) {
    list.push(join(process.env.ProgramFiles, 'OpenCode Rune', 'opencode-cli.exe'))
    list.push(join(process.env.ProgramFiles, 'opencode', 'opencode.exe'))
  }
  const home = homedir()
  list.push(join(home, '.opencode', 'bin', 'opencode.exe'))
  list.push(join(home, '.opencode', 'bin', 'opencode'))
  list.push(join(home, '.local', 'bin', 'opencode.exe'))
  list.push(join(home, '.local', 'bin', 'opencode'))
  const pathValue = process.env.PATH || process.env.Path || ''
  for (const dir of pathValue.split(delimiter)) {
    if (!dir) continue
    for (const name of ['opencode-cli.exe', 'opencode.exe', 'opencode-cli', 'opencode']) {
      list.push(join(dir, name))
    }
  }
  return list
}

export function findInstalledRuntime(dataDir) {
  for (const candidate of candidateBinaries(dataDir)) {
    try {
      if (candidate && existsSync(candidate) && statSync(candidate).isFile()) return candidate
    } catch { /* ignore */ }
  }
  return undefined
}

function resolveSource(dataDir) {
  const settings = settingsOf(dataDir)
  const url = String(process.env.OCBOT_RUNTIME_URL || settings.runtimeUrl || DEFAULT_RUNTIME_URL).trim()
  const sha256 = String(process.env.OCBOT_RUNTIME_SHA256 || settings.runtimeSha256 || '').trim()
  return { url, sha256 }
}

const localPathOf = (url) => {
  if (existsSync(url)) return url
  if (url.startsWith('file:')) {
    try { return fileURLToPath(url) } catch { return undefined }
  }
  return undefined
}

async function downloadTo(url, destination, onProgress) {
  const local = localPathOf(url)
  if (local !== undefined) {
    const info = await stat(local)
    if (!info.isFile()) throw new Error('Runtime file not found')
    await copyFile(local, destination)
    onProgress(info.size, info.size)
    return info.size
  }
  let response
  try {
    response = await fetch(url, {
      redirect: 'follow',
      headers: { 'user-agent': 'OCBot/0.1', accept: '*/*' },
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    })
  } catch (error) {
    throw new Error('Could not reach the runtime download server: ' + (error?.message ?? String(error)))
  }
  if (!response.ok) throw new Error('Runtime download answered HTTP ' + response.status)
  const total = Number(response.headers.get('content-length')) || 0
  onProgress(0, total)
  if (!response.body) {
    const buffer = Buffer.from(await response.arrayBuffer())
    const fd = openSync(destination, 'w')
    try { writeSync(fd, buffer) } finally { closeSync(fd) }
    onProgress(buffer.length, buffer.length)
    return buffer.length
  }
  const reader = response.body.getReader()
  const fd = openSync(destination, 'w')
  let received = 0
  let lastTick = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      writeSync(fd, Buffer.from(value))
      received += value.byteLength
      const now = Date.now()
      if (now - lastTick > 500) {
        lastTick = now
        onProgress(received, total)
      }
    }
  } finally {
    try { closeSync(fd) } catch { /* ignore */ }
  }
  onProgress(received, total)
  return received
}

async function sha256OfFile(filePath) {
  return await new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const input = createReadStream(filePath)
    input.on('data', (chunk) => hash.update(chunk))
    input.on('end', () => resolve(hash.digest('hex')))
    input.on('error', reject)
  })
}

const run = (command, args, options = {}) => new Promise((resolve) => {
  execFile(command, args, { windowsHide: true, timeout: 180_000, maxBuffer: 8 * 1024 * 1024, ...options }, (error, stdout, stderr) => {
    resolve({ ok: !error, error, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
  })
})

async function extractRuntime(zipPath, dataDir, log) {
  const target = runtimeDir(dataDir)
  const staging = join(dataDir, 'runtime.staging')
  await rm(staging, { recursive: true, force: true })
  await mkdir(staging, { recursive: true })

  // Windows 10's bsdtar reads zip archives and takes member names.
  let extracted = false
  if (process.platform === 'win32') {
    runner: {
      const tar = await run('tar.exe', ['-xf', zipPath, '-C', staging, 'opencode-cli.exe', 'opencode-cli.version'])
      if (tar.ok && existsSync(join(staging, 'opencode-cli.exe'))) { extracted = true; break runner }
      // Fall back to PowerShell's Expand-Archive when bsdtar is unavailable.
      const ps = await run('powershell.exe', [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
        "Expand-Archive -LiteralPath '" + zipPath.replaceAll("'", "''") + "' -DestinationPath '" + staging.replaceAll("'", "''") + "' -Force",
      ])
      if (ps.ok && existsSync(join(staging, 'opencode-cli.exe'))) extracted = true
    }
  } else {
    const unzip = await run('unzip', ['-o', zipPath, 'opencode-cli', '-d', staging])
    if (unzip.ok && existsSync(join(staging, 'opencode-cli'))) extracted = true
  }
  if (!extracted) {
    await rm(staging, { recursive: true, force: true })
    throw new Error('The runtime archive did not contain opencode-cli.exe')
  }

  await rm(target, { recursive: true, force: true })
  await mkdir(dirname(target), { recursive: true })
  try {
    await rename(staging, target)
  } catch {
    await mkdir(target, { recursive: true })
    for (const name of ['opencode-cli.exe', 'opencode-cli.version']) {
      const source = join(staging, name)
      if (!existsSync(source)) continue
      await copyFile(source, join(target, name))
    }
    await rm(staging, { recursive: true, force: true })
  }
  const bin = join(target, 'opencode-cli.exe')
  if (!existsSync(bin)) throw new Error('Runtime extraction did not produce opencode-cli.exe')
  return bin
}

async function verifyBinary(bin) {
  const result = await run(bin, ['--version'], { timeout: 20_000 })
  if (!result.ok) throw new Error('The installed runtime did not start: ' + (result.stderr || result.stdout || 'unknown error').slice(0, 300))
  const version = (result.stdout.split(/\r?\n/).find((line) => line.trim() !== '') ?? '').trim()
  return version || 'unknown'
}

// Download, verify and install the runtime into <dataDir>/runtime. Returns the binary
// path; throws with a readable message and leaves an error status when it cannot.
export async function installRuntime({ dataDir, log, url, sha256 } = {}) {
  const source = resolveSource(dataDir)
  const targetUrl = String(url || source.url)
  const expectedHash = String(sha256 || source.sha256 || '').trim().toLowerCase()
  const failure = (message) => {
    writeRuntimeStatus(dataDir, { state: 'error', message }, log)
    throw new Error(message)
  }
  if (process.platform !== 'win32') failure('Automatic runtime installation is only implemented on Windows')
  if (typeof targetUrl !== 'string' || targetUrl === '') failure('No runtime download source is configured')

  const target = runtimeDir(dataDir)
  mkdirSync(target, { recursive: true })
  const downloadPath = join(target, 'download.part')
  const directExe = /\.exe(?:[?#].*)?$/i.test(targetUrl)

  writeRuntimeStatus(dataDir, { state: 'downloading', url: targetUrl, received: 0, total: 0, message: '正在下载运行时…' })
  log('info', 'runtime download started', { url: targetUrl })
  let received = 0
  let total = 0
  const onProgress = (got, size) => {
    received = got
    total = Number(size) || 0
    writeRuntimeStatus(dataDir, {
      state: 'downloading', url: targetUrl, received: got, total,
      message: total > 0 ? '正在下载运行时 ' + Math.round((got / total) * 100) + '%' : '正在下载运行时…',
    }, log)
  }
  try {
    await downloadTo(targetUrl, downloadPath, onProgress)
  } catch (error) {
    await rm(downloadPath, { force: true }).catch(() => {})
    failure(error?.message ?? 'Runtime download failed')
  }
  if (expectedHash !== '') {
    const actual = await sha256OfFile(downloadPath)
    if (actual.toLowerCase() !== expectedHash) {
      await rm(downloadPath, { force: true }).catch(() => {})
      failure('Runtime checksum mismatch')
    }
  }
  writeRuntimeStatus(dataDir, { state: 'extracting', received, total, message: '正在安装运行时…' }, log)
  let binary
  try {
    if (directExe) {
      const dest = runtimeBinary(dataDir)
      await rm(dest, { force: true }).catch(() => {})
      await rename(downloadPath, dest).catch(async () => {
        await copyFile(downloadPath, dest)
        await rm(downloadPath, { force: true })
      })
      binary = dest
    } else {
      binary = await extractRuntime(downloadPath, dataDir, log)
      try {
        const versionFile = join(target, 'opencode-cli.version')
        if (!existsSync(versionFile) && process.platform === 'win32') {
          await run('tar.exe', ['-xf', downloadPath, '-C', target, 'opencode-cli.version'])
        }
      } catch { /* optional */ }
      await rm(downloadPath, { force: true }).catch(() => {})
    }
    const version = await verifyBinary(binary)
    writeRuntimeStatus(dataDir, { state: 'ready', binary, version, message: '运行时已就绪' }, log)
    log('info', 'runtime installed', { binary, version, bytes: received })
    return { ok: true, binary, version, bytes: received }
  } catch (error) {
    writeRuntimeStatus(dataDir, { state: 'error', message: error?.message ?? 'Runtime installation failed' }, log)
    throw error
  }
}
