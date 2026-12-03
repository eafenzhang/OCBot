// Process entry: resolve config, bind, print exactly one handshake line on stdout,
// then never write to stdout again. The shell parses that line and polls /healthz.

import { assertConfig, loadConfig } from './config.mjs'
import { startServer } from './http/server.mjs'

const startedAt = Date.now()

const log = (level, message, fields = {}) => {
  const line = JSON.stringify({ t: new Date().toISOString(), level, message, ...fields })
  process.stderr.write(line + '\n')
}

async function main() {
  const config = assertConfig(loadConfig())
  const app = startServer(config, { log })
  const address = await app.listen()

  process.stdout.write(JSON.stringify({
    type: 'ready',
    pid: process.pid,
    host: config.host,
    port: address.port,
    ms: Date.now() - startedAt,
  }) + '\n')

  log('info', 'engine listening', { port: address.port, ui: config.uiDir || null })

  const shutdown = async (signal) => {
    log('info', 'shutting down', { signal })
    await app.close().catch(() => {})
    process.exit(0)
  }

  process.on('SIGINT', () => void shutdown('SIGINT'))
  process.on('SIGTERM', () => void shutdown('SIGTERM'))
  if (config.supervised) {
    // The shell closing our stdin means it is gone: do not outlive it.
    process.stdin.on('end', () => void shutdown('stdin-eof'))
    process.stdin.resume()
  }
}

main().catch((error) => {
  log('error', 'engine failed to start', { message: error?.message })
  process.exit(1)
})