// Environment is the only input: the shell already resolved paths and ports.
// Nothing here writes to disk, so a misconfigured engine fails loudly and early.

const DEFAULT_PORT = 0
const DEFAULT_HOST = '127.0.0.1'

const int = (raw, fallback) => {
  if (raw === undefined || raw === '') return fallback
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) ? n : fallback
}

export function loadConfig(env = process.env) {
  return {
    host: DEFAULT_HOST,
    port: int(env.OCBOT_PORT, DEFAULT_PORT),
    token: env.OCBOT_TOKEN ?? '',
    dataDir: env.OCBOT_DATA_DIR ?? '',
    uiDir: env.OCBOT_UI_DIR ?? '',
    opencode: {
      url: env.OCBOT_OPENCODE_URL ?? '',
      auth: env.OCBOT_OPENCODE_AUTH ?? '',
    },
    logLevel: env.OCBOT_LOG_LEVEL ?? 'info',
  }
}

export function assertConfig(config) {
  const missing = []
  if (!config.dataDir) missing.push('OCBOT_DATA_DIR')
  // `OCBOT_OPENCODE_URL` is optional: without it the engine starts its own server.
  if (missing.length > 0) {
    throw new Error(`missing required environment: ${missing.join(', ')}`)
  }
  return config
}