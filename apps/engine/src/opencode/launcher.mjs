// Owns the opencode server the engine talks to.
//
// A URL in the environment wins (a dev server, a remote one). Otherwise an already
// installed runtime is used (bundled CLI, OpenCode Rune, a downloaded runtime, PATH);
// when none exists the runtime is downloaded from the release channel into
// <dataDir>/runtime and smoke-tested before it starts. That is what makes a slim
// standalone program bootstrap itself on a machine that has never seen opencode.

import { spawn } from 'node:child_process'
import { installRuntime, findInstalledRuntime, runtimeBinary, runtimeStatusPath, writeRuntimeStatus } from '../domain/runtime.mjs'

const HANDSHAKE_MS = 20_000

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

async function spawnOpencode(bin, log) {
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

export async function ensureOpencode({ config, log }) {
  if (config.opencode.url) {
    writeRuntimeStatus(config.dataDir, { state: 'external', message: 'Using the configured opencode server' }, log)
    return { url: config.opencode.url, auth: config.opencode.auth, stop: async () => {}, runtime: { state: 'external' } }
  }

  const forced = process.env.OCBOT_FORCE_RUNTIME_INSTALL === '1'
  let bin = forced ? undefined : findInstalledRuntime(config.dataDir)
  let runtime
  if (bin !== undefined) {
    runtime = { state: 'detected', binary: bin, message: '已检测到本机运行时' }
    writeRuntimeStatus(config.dataDir, runtime, log)
    log('info', 'runtime detected', { binary: bin })
  } else {
    log('warn', 'no local runtime found; installing online')
    const installed = await installRuntime({ dataDir: config.dataDir, log })
    bin = installed.binary
    runtime = { state: 'installed', binary: bin, version: installed.version, message: '运行时已安装' }
  }

  try {
    const started = await spawnOpencode(bin, log)
    return { ...started, runtime }
  } catch (error) {
    // A local runtime that cannot start is not fatal: install a private copy once.
    const ownRuntime = runtimeBinary(config.dataDir)
    if (!forced && bin !== ownRuntime) {
      log('warn', 'detected runtime failed to start; installing a private copy', { message: error?.message })
      const installed = await installRuntime({ dataDir: config.dataDir, log }).catch(() => null)
      if (installed?.ok === true) {
        const started = await spawnOpencode(installed.binary, log)
        return { ...started, runtime: { state: 'installed', binary: installed.binary, version: installed.version } }
      }
    }
    throw error
  }
}
