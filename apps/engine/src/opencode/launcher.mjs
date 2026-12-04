// Owns the opencode server the engine talks to.
//
// A URL in the environment wins (a dev server, a remote one). Without it the engine
// starts its own `opencode serve --port 0`, reads the address and password the server
// prints, and stops it with the engine. That is what makes a plugin install survive a
// reboot: nothing outside the plugin has to be running.

import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

const HANDSHAKE_MS = 20_000

const candidates = () => {
  const list = []
  if (process.env.OCBOT_OPENCODE_BIN) list.push(process.env.OCBOT_OPENCODE_BIN)
  // A packaged OC Bot carries the CLI beside the engine so it needs no Rune install.
  const appDir = dirname(process.execPath)
  list.push(join(appDir, 'opencode-cli.exe'))
  list.push(join(appDir, 'resources', 'opencode', 'opencode-cli.exe'))
  if (process.env.LOCALAPPDATA) {
    list.push(join(process.env.LOCALAPPDATA, 'Programs', 'OpenCode Rune', 'opencode-cli.exe'))
  }
  if (process.env.APPDATA) {
    // Rune keeps the CLI under <data>/cli/<version>/; take the newest folder.
    const root = join(process.env.APPDATA, 'rune-opencode', 'cli')
    if (existsSync(root)) {
      const versions = readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
        .reverse()
      for (const version of versions) list.push(join(root, version, 'opencode-cli.exe'))
    }
  }
  list.push(join(homedir(), '.opencode', 'bin', 'opencode'))
  list.push('opencode')
  return list
}

function findBinary() {
  for (const candidate of candidates()) {
    if (candidate === 'opencode') return candidate
    if (existsSync(candidate)) return candidate
  }
  return 'opencode'
}

function readHandshake(child) {
  return new Promise((resolve, reject) => {
    let out = ''
    let err = ''
    let done = false
    const finish = (fn, value) => {
      if (done) return
      done = true
      clearTimeout(timer)
      fn(value)
    }
    const timer = setTimeout(() => finish(reject, new Error(`opencode did not report an address within ${HANDSHAKE_MS}ms`)), HANDSHAKE_MS)

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      out += chunk
      const url = /server listening on (http:\/\/\S+)/.exec(out)?.[1]
      const password = /server password (\S+)/.exec(out)?.[1]
      if (url && password) finish(resolve, { url, password })
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => { err += chunk; if (err.length > 8000) err = err.slice(-8000) })
    child.on('exit', (code) => finish(reject, new Error(`opencode exited during startup (${code}): ${err.trim()}`)))
    child.on('error', (error) => finish(reject, error))
  })
}

export async function ensureOpencode({ config, log }) {
  if (config.opencode.url) {
    return { url: config.opencode.url, auth: config.opencode.auth, stop: async () => {} }
  }

  const bin = findBinary()
  log('info', 'starting opencode', { bin })
  const child = spawn(bin, ['serve', '--hostname', '127.0.0.1', '--port', '0'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: process.env,
  })

  const { url, password } = await readHandshake(child)
  const auth = 'Basic ' + Buffer.from(`opencode:${password}`).toString('base64')
  log('info', 'opencode ready', { url })

  // Keep draining stderr: a full pipe would block the server once it logs enough.
  child.stderr.resume()

  return {
    url,
    auth,
    stop: async () => {
      if (!child.killed) child.kill()
    },
  }
}