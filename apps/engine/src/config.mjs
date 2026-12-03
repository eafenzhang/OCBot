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
    port: int(env.OPENBOT_PORT, DEFAULT_PORT),
    token: env.OPENBOT_TOKEN ?? '',
    dataDir: env.OPENBOT_DATA_DIR ?? '',
    uiDir: env.OPENBOT_UI_DIR ?? '',
    // Set by the shell: closing stdin means the shell is gone and we must not outlive it.
    // Left off in local runs so a detached terminal or Start-Process does not kill us.
    supervised: env.OPENBOT_SUPERVISED === '1',
    opencode: {
      url: env.OPENBOT_OPENCODE_URL ?? '',
      auth: env.OPENBOT_OPENCODE_AUTH ?? '',
    },
    logLevel: env.OPENBOT_LOG_LEVEL ?? 'info',
  }
}

export function assertConfig(config) {
  const missing = []
  if (!config.dataDir) missing.push('OPENBOT_DATA_DIR')
  if (!config.opencode.url) missing.push('OPENBOT_OPENCODE_URL')
  if (missing.length > 0) {
    throw new Error(`missing required environment: ${missing.join(', ')}`)
  }
  return config
}