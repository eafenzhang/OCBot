// Process entry: resolve config, bind, print exactly one handshake line on stdout,
// then never write to stdout again. The shell parses that line and polls /healthz.

import { appendFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertConfig, loadConfig } from './config.mjs'
import { startServer } from './http/server.mjs'
import { ensureOpencode } from './opencode/launcher.mjs'

const startedAt = Date.now()

// Startup evidence outlives the process: stdout belongs to the supervisor and stderr
// may be redirected to a file nobody reads. A plugin launch has no supervisor at all.
const trace = (line) => {
  try { appendFileSync(join(tmpdir(), 'ocbot-engine.log'), `${new Date().toISOString()} ${line}\n`) } catch { /* logging must never fail startup */ }
}

// A launcher-started engine has no terminal: stderr goes nowhere. OCBOT_LOG_FILE keeps
// the same lines on disk, capped at startup so a long-running install cannot fill it.
const logFile = process.env.OCBOT_LOG_FILE ?? ''
if (logFile !== '') {
  try {
    if (statSync(logFile).size > 5 * 1024 * 1024) rmSync(logFile, { force: true })
  } catch { /* no file yet */ }
}

const log = (level, message, fields = {}) => {
  const line = JSON.stringify({ t: new Date().toISOString(), level, message, ...fields })
  process.stderr.write(line + '\n')
  if (logFile !== '') {
    try { appendFileSync(logFile, line + '\n') } catch { /* logging must never fail a request */ }
  }
}

async function main() {
  const config = assertConfig(loadConfig())

  // A configured URL is used as is; otherwise this engine owns the server it talks to.
  let opencode = { url: '', auth: '', stop: async () => {} }
  try {
    opencode = await ensureOpencode({ config, log })
  } catch (error) {
    trace(`opencode failed pid=${process.pid} ${error?.message}`)
    log('error', 'opencode did not start', { message: error?.message })
  }
  config.opencode = { url: opencode.url, auth: opencode.auth }

  trace(`boot pid=${process.pid} data=${config.dataDir} ui=${config.uiDir} opencode=${config.opencode.url || 'none'}`)
  const app = startServer(config, { log })
  const address = await app.listen()

  process.stdout.write(JSON.stringify({
    type: 'ready',
    pid: process.pid,
    host: config.host,
    port: address.port,
    ms: Date.now() - startedAt,
  }) + '\n')

  // Hourly usage starts from this run; opencode keeps no history to backfill.
  void app.usage?.start?.()

  trace(`ready pid=${process.pid} port=${address.port}`)
  log('info', 'engine listening', { port: address.port, ui: config.uiDir || null })

  const shutdown = async (signal) => {
    log('info', 'shutting down', { signal })
    await app.close().catch(() => {})
    await opencode.stop().catch(() => {})
    process.exit(0)
  }

  process.on('SIGINT', () => void shutdown('SIGINT'))
  process.on('SIGTERM', () => void shutdown('SIGTERM'))

  // A launcher-started engine outlives its launcher. It ends itself once no window has
  // been connected and no request has arrived for OCBOT_IDLE_EXIT_SECONDS.
  const idleSeconds = Number(process.env.OCBOT_IDLE_EXIT_SECONDS ?? 0)
  if (Number.isFinite(idleSeconds) && idleSeconds > 0) {
    setInterval(() => {
      if (app.activity.sse === 0 && Date.now() - app.activity.last > idleSeconds * 1000) {
        void shutdown('idle')
      }
    }, 30_000)
  }
  // No stdin-EOF suicide: a plugin-spawned child has stdin closed from the start, and
  // an immediate EOF made the engine exit right after binding. Both hosts kill the
  // child when they go away (the shell's supervisor, the plugin's Process handle).
}

main().catch((error) => {
  trace(`failed pid=${process.pid} ${error?.message}`)
  log('error', 'engine failed to start', { message: error?.message })
  process.exit(1)
})