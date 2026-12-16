// The dispatcher mirrors DS Bot's channel.js switch, but only for endpoints OC Bot
// serves. Unknown endpoints are refused instead of failing the request, so a newer UI
// can still boot against an older engine.

import { dirname, join } from 'node:path'
import { exec } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { NOT_IMPLEMENTED, UNSUPPORTED, fail, ok } from '../http/envelope.mjs'
import { botView, buildState, effortList, modelRefOf } from '../domain/state.mjs'

// DS Bot's own services: secrets, connectors, mail, phone pairing, IM bridges, its open
// API, capability approvals, telemetry, its updater, and local-agent hosting (opencode is
// that role here). The UI surfaces for these are removed at build time; this list keeps
// stray calls answering honestly instead of "not implemented yet".
const REMOVED_PREFIXES = [
  'secret-', 'connector-', 'mail-', 'phone-', 'im-', 'api-', 'capability-',
  'telemetry-', 'diagnostics-', 'local-agent-',
]
const REMOVED_ENDPOINTS = new Set([
  'bot-capability', 'update-install', 'dsh-update-install', 'release-notes-claim', 'repo-stars',
])

const isRemoved = (endpoint) =>
  REMOVED_ENDPOINTS.has(endpoint) || REMOVED_PREFIXES.some((prefix) => endpoint.startsWith(prefix))

export const MVP_ENDPOINTS = new Set([
  'state', 'chat', 'earlier', 'send', 'stop-chat', 'models', 'efforts',
  'approval-answer', 'answer-question', 'dismiss-question', 'new-part',
  'create-bot', 'update-bot', 'delete-bot', 'create-room', 'room-chat',
  'stage-image', 'stage-file', 'file-text', 'folder-list', 'notices',
  'providers', 'provider-detail', 'provider-save', 'provider-key', 'provider-remove', 'update-check',
  'settings-get', 'settings-set', 'autostart-get', 'autostart-set',
  'workspace-list', 'workspace-read', 'workspace-search', 'workspace-write', 'workspace-find', 'workspace-watch', 'workspace-unwatch', 'workspace-open', 'terminal-run', 'usage-summary', 'usage-limits', 'skill-list', 'mcp-list', 'session-diff', 'session-revert', 'session-compact', 'command-list', 'command-run', 'agent-list', 'agent-set',
  'terminal-open', 'terminal-list', 'terminal-read', 'terminal-input', 'terminal-resize', 'terminal-rename', 'terminal-clear', 'terminal-close', 'terminal-shells', 'usage-hourly', 'usage-sample',
  'create-room', 'update-room', 'delete-room', 'room-chat', 'group-rows', 'group-search', 'room-progress', 'room-todo',
  'stop-room-work', 'stop-member-work',
  'set-prefs', 'folders', 'team-workspace', 'folder-pick', 'folder-mkdir', 'background-add', 'background-picture',
  'set-chat-background', 'run-stats', 'markdown-image', 'file-download', 'thinking', 'duplicate-bot', 'set-main',
  'presets', 'session-fork', 'provider-test', 'dismiss-view', 'set-flags', 'provider-add', 'provider-models', 'schedules', 'schedule-create', 'schedule-delete', 'schedule-pause', 'schedule-enable', 'schedule-run',
  'memory-view', 'memory-add', 'memory-edit', 'memory-forget', 'memory-pin', 'memory-move', 'memory-layer', 'memory-history', 'memory-restore', 'memory-tidy-undo', 'memory-ask',
  'usage', 'side-new', 'side-ask', 'side-cancel', 'side-close', 'btw-delete', 'changes-check', 'workspace-changes',
  'section-save', 'section-order', 'section-delete',
  'avatar-library', 'avatar-import', 'avatar-delete', 'avatar',
  'permission-list', 'permission-delete', 'job-list', 'job-cancel', 'session-compact', 'vcs-base', 'vcs-diff', 'vcs-init',
  'artifacts-list', 'blobs-list', 'blob-read',
  'mcp-list', 'mcp-save', 'mcp-delete', 'mcp-connect', 'mcp-disconnect',
  'session-export', 'session-import', 'vcs-info', 'worktree-list', 'worktree-create', 'worktree-remove', 'worktree-switch',
  'automation-list', 'automation-create', 'automation-update', 'automation-delete', 'automation-action',
])

// Parse a unified diff into the hunk rows DS Bot's change review renders.
function patchHunks(patch) {
  const hunks = []
  let current = null
  for (const line of String(patch ?? '').split(/\r?\n/)) {
    const header = /^@@\s+-([0-9]+)(?:,[0-9]+)?\s+\+([0-9]+)(?:,[0-9]+)?\s+@@/.exec(line)
    if (header !== null) {
      current = { oldStart: Number(header[1]), newStart: Number(header[2]), lines: [] }
      hunks.push(current)
      continue
    }
    if (current === null) continue
    if (line.startsWith('\\')) continue
    if (line.startsWith('+') || line.startsWith('-') || line.startsWith(' ')) current.lines.push(line)
  }
  return hunks
}

async function sessionChangeList(opencode, sessionId) {
  const raw = await opencode.sessionDiff(sessionId).catch(() => undefined)
  const list = Array.isArray(raw) ? raw : (raw?.data ?? [])
  return Array.isArray(list) ? list : []
}

async function mcpServerList(opencode) {
  const raw = await opencode.request('/mcp').catch(() => undefined)
  const list = Array.isArray(raw) ? raw : (raw?.data ?? [])
  return (Array.isArray(list) ? list : []).map((entry) => {
    const status = entry?.status
    const state = typeof status === 'string'
      ? status
      : typeof status?.status === 'string'
        ? status.status
        : String(entry?.state ?? status ?? 'unknown')
    return {
      id: String(entry?.name ?? entry?.id ?? ''),
      name: String(entry?.name ?? entry?.id ?? ''),
      status: state,
      ...(typeof status?.error === 'string' && status.error !== '' ? { error: status.error } : {}),
      ...(typeof entry?.title === 'string' && entry.title !== '' ? { title: entry.title } : {}),
    }
  }).filter((entry) => entry.id !== '')
}

const mcpConfigOf = (body = {}) => {
  const name = String(body.name ?? '').trim()
  if (name === '' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name)) {
    throw Object.assign(new Error('MCP server name must use letters, digits, dot, dash or underscore'), { code: 'bot/invalid' })
  }
  const transport = String(body.transport ?? body.type ?? 'stdio')
  const mapOf = (value) => {
    if (value === null || value === undefined) return undefined
    if (typeof value !== 'object' || Array.isArray(value)) throw Object.assign(new Error('Environment and headers must be JSON objects'), { code: 'bot/invalid' })
    const out = {}
    for (const [key, item] of Object.entries(value)) out[String(key)] = String(item ?? '')
    return Object.keys(out).length > 0 ? out : undefined
  }
  let config
  if (transport === 'stdio' || transport === 'local') {
    const command = typeof body.command === 'string' ? body.command.trim() : Array.isArray(body.command) ? String(body.command[0] ?? '').trim() : ''
    if (command === '') throw Object.assign(new Error('Local MCP server needs a command'), { code: 'bot/invalid' })
    const args = Array.isArray(body.args) ? body.args.map(String) : (Array.isArray(body.command) ? body.command.slice(1).map(String) : [])
    const environment = mapOf(body.env ?? body.environment)
    config = { type: 'local', command: [command, ...args], ...(environment === undefined ? {} : { environment }) }
  } else if (transport === 'http' || transport === 'remote' || transport === 'streamable-http') {
    const url = typeof body.url === 'string' ? body.url.trim() : ''
    if (url === '') throw Object.assign(new Error('Remote MCP server needs a URL'), { code: 'bot/invalid' })
    const headers = mapOf(body.headers)
    config = { type: 'remote', url, ...(headers === undefined ? {} : { headers }) }
  } else {
    throw Object.assign(new Error('Unknown MCP transport'), { code: 'bot/invalid' })
  }
  if (body.disabled === true) config.disabled = true
  return { name, config }
}

export function createHandlers(ctx) {
  const { config, team, opencode, catalog, approvals, forms, staged, workspace, backgrounds, schedules, memory, side, sections, avatars, rooms, update, terminals, usage, autostart } = ctx

  const newTransferId = (prefix) => {
    const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
    const bytes = randomBytes(26)
    let out = ''
    for (let i = 0; i < 26; i += 1) out += alphabet[bytes[i] % alphabet.length]
    return prefix + out
  }

  // DS Bot's requestId is a UUID; opencode requires prompt message ids with the msg_ prefix.
  // Derive the id from requestId so a retried send keeps the same message id.
  const promptMessageId = (requestId) => {
    if (requestId.startsWith('msg_')) return requestId
    const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
    const digest = createHash('sha256').update(requestId).digest()
    let out = ''
    for (let i = 0; i < 26; i += 1) out += alphabet[digest[i] % alphabet.length]
    return 'msg_' + out
  }

  // Two imports of the same export must not collide with the original session or its
  // message ids. Rewrite every occurrence of the old ids inside the transfer payload.
  const remapTransfer = (data, directory) => {
    const oldSession = String(data?.info?.id ?? '')
    const map = new Map()
    if (oldSession !== '') map.set(oldSession, newTransferId('ses_'))
    for (const message of Array.isArray(data?.messages) ? data.messages : []) {
      if (typeof message?.id === 'string' && message.id !== '') map.set(message.id, newTransferId('msg_'))
    }
    const walk = (value) => {
      if (typeof value === 'string') return map.get(value) ?? value
      if (Array.isArray(value)) return value.map(walk)
      if (value !== null && typeof value === 'object') {
        const out = {}
        for (const [key, item] of Object.entries(value)) out[key] = walk(item)
        return out
      }
      return value
    }
    const info = { ...walk(data.info ?? {}) }
    delete info.fork
    delete info.revert
    if (directory) info.location = { directory }
    return { info, messages: Array.isArray(data.messages) ? data.messages.map(walk) : [] }
  }

  const resolveBot = (id) => {
    if (typeof id === 'string' && id !== '') {
      const direct = team.bot(id)
      if (direct) return direct
      const bySession = team.state.bots.find((bot) => bot.sessionId === id)
      if (bySession) return bySession
      // An earlier part of a Bot's chat is still one of its sessions.
      const byPart = team.state.bots.find((bot) => Array.isArray(bot.parts) && bot.parts.includes(id))
      if (byPart) return byPart
    }
    return team.main()
  }

  // Providers are opencode's configured providers (its /config documents) plus the
  // credential store. DS Bot's page wants them flat, with each model's ref and a key
  // state; those documents are the only honest source on this host.
  const PROVIDER_PROTOCOLS = ['openai-completions']
  const PROVIDER_DEFAULTS = { contextWindow: 128000, maxTokens: 16384, input: ['text'] }
  const PROVIDER_REASONING = ['low', 'medium', 'high']
  const PROVIDER_PRESETS = [
    { id: 'deepseek', name: 'DeepSeek API', baseURL: 'https://api.deepseek.com/v1', models: ['deepseek-chat', 'deepseek-reasoner'] },
    { id: 'openai', name: 'OpenAI', baseURL: 'https://api.openai.com/v1', models: ['gpt-4.1', 'gpt-4.1-mini'] },
    { id: 'zai-api', name: 'Z.AI', baseURL: 'https://api.z.ai/api/paas/v4', models: ['glm-5.3', 'glm-5.3-flash', 'glm-5.2', 'glm-4.7'] },
    { id: 'zai-api-cn', name: 'Zhipu (GLM) CN', baseURL: 'https://open.bigmodel.cn/api/paas/v4', models: ['glm-5.3', 'glm-5.3-flash', 'glm-5.2', 'glm-4.7'] },
    { id: 'qwen', name: 'Qwen (DashScope)', baseURL: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', models: ['qwen4-max-preview', 'qwen3.8-max', 'qwen3.8-flash', 'qwen3.7-plus'] },
    { id: 'qwen-cn', name: 'Qwen (DashScope) CN', baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', models: ['qwen4-max-preview', 'qwen3.8-max', 'qwen3.8-flash', 'qwen3.7-plus'] },
    { id: 'stepfun', name: 'StepFun', baseURL: 'https://api.stepfun.ai/v1', models: ['step-5-preview', 'step-3.7-flash', 'step-3.5-flash'] },
    { id: 'stepfun-cn', name: 'StepFun CN', baseURL: 'https://api.stepfun.com/v1', models: ['step-5-preview', 'step-3.7-flash', 'step-3.5-flash'] },
    { id: 'volcengine-cn', name: 'Volcengine Ark CN', baseURL: 'https://ark.cn-beijing.volces.com/api/v3', models: ['doubao-seed-2.1-pro', 'doubao-seed-2.1-lite', 'doubao-seed-2.0-code'] },
    { id: 'minimax-token-plan', name: 'MiniMax Token Plan', baseURL: 'https://api.minimax.io/v1', models: ['MiniMax-M3.1-Flash', 'MiniMax-M3', 'MiniMax-M2.7'] },
    { id: 'minimax-token-plan-cn', name: 'MiniMax Token Plan CN', baseURL: 'https://api.minimaxi.com/v1', models: ['MiniMax-M3.1-Flash', 'MiniMax-M3', 'MiniMax-M2.7'] },
    { id: 'kimi-coding-global', name: 'Kimi Code', baseURL: 'https://api.kimi.ai/coding/v1', models: ['k3.1-pro', 'k3.1-pro-highspeed', 'k3', 'kimi-for-coding'] },
  ]

  const configDocs = async () => {
    const raw = await opencode.request('/config').catch(() => [])
    return Array.isArray(raw) ? raw : (raw?.data ?? [])
  }

  const chatModelsOf = (id, provider) => Object.entries(provider?.models ?? {})
    .filter(([, model]) => model?.disabled !== true)
    .filter(([, model]) => model?.type === undefined || model.type === 'text' || model.type === 'chat')
    .map(([modelId, model]) => ({ id: modelId, ref: id + '/' + modelId, name: model?.name ?? modelId }))

  // opencode reads global configuration from <config dir>/opencode.json. Adding a custom
  // provider means merging a providers entry into that file and asking opencode to reload.
  async function configFilePath() {
    const raw = await opencode.request('/config').catch(() => [])
    const docs = Array.isArray(raw) ? raw : (raw?.data ?? [])
    const dir = docs.find((doc) => doc?.type === 'directory' && typeof doc.path === 'string')?.path
      ?? docs.find((doc) => typeof doc?.path === 'string')?.path
    if (typeof dir !== 'string' || dir === '') return undefined
    for (const name of ['opencode.json', 'opencode.jsonc']) {
      const candidate = join(dir, name)
      if (existsSync(candidate)) return candidate
    }
    return join(dir, 'opencode.json')
  }

  function readConfigText(file) {
    if (!existsSync(file)) return { ok: true, config: {} }
    let text = readFileSync(file, 'utf8')
    // JSONC comments; strip line and block comments outside strings before parsing.
    if (file.endsWith('.jsonc')) {
      text = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    }
    try {
      const parsed = JSON.parse(text)
      return { ok: true, config: parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {} }
    } catch (error) {
      return { ok: false, error: 'opencode.json is not valid JSON: ' + (error?.message ?? 'parse error') }
    }
  }

  async function rawProviderEntries() {
    const file = await configFilePath()
    if (file === undefined) return {}
    const read = readConfigText(file)
    if (!read.ok) return {}
    const providers = read.config?.providers
    return providers !== null && typeof providers === 'object' && !Array.isArray(providers) ? providers : {}
  }

  async function rawProviderEntry(providerId) {
    const providers = await rawProviderEntries()
    const entry = providers[providerId]
    return entry !== null && typeof entry === 'object' && !Array.isArray(entry) ? entry : undefined
  }

  async function writeProviderConfig(providerId, entry) {
    const file = await configFilePath()
    if (file === undefined) return { ok: false, error: 'opencode has no config directory' }
    const read = readConfigText(file)
    if (!read.ok) return read
    const config = read.config
    const providers = config.providers !== null && typeof config.providers === 'object' && !Array.isArray(config.providers)
      ? { ...config.providers }
      : {}
    if (entry === null) delete providers[providerId]
    else providers[providerId] = entry
    if (Object.keys(providers).length === 0) delete config.providers
    else config.providers = providers
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify(config, null, 2) + '\n', 'utf8')
    } catch (error) {
      return { ok: false, error: 'Could not write opencode.json: ' + (error?.message ?? 'write failed') }
    }
    await opencode.request('/location/reload', { method: 'POST', body: {} }).catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 250))
    catalog.invalidate?.()
    return { ok: true, file }
  }

  async function providerConfigOf(providerId) {
    const documents = await configDocs()
    for (const document of documents) {
      const provider = document?.info?.providers?.[providerId]
      if (provider !== undefined) return provider
    }
    return undefined
  }

  const modelListOf = (raw) => {
    if (Array.isArray(raw)) return raw
    if (raw !== null && typeof raw === 'object') {
      return Object.entries(raw).map(([id, model]) => ({
        id,
        ...(model !== null && typeof model === 'object' ? model : {}),
        ...(typeof model?.name === 'string' && model.name !== '' ? { name: model.name } : {}),
      }))
    }
    return []
  }

  const modelEntriesOf = (rawModels) => {
    const models = {}
    for (const item of Array.isArray(rawModels) ? rawModels : []) {
      const id = typeof item === 'string' ? item.trim() : (typeof item?.id === 'string' ? item.id.trim() : '')
      if (id === '') continue
      const entry = {}
      if (item !== null && typeof item === 'object') {
        for (const [key, value] of Object.entries(item)) {
          if (key === 'id' || value === undefined || value === null) continue
          if (key === 'name' && (typeof value !== 'string' || value.trim() === '' || value.trim() === id)) continue
          entry[key] = value
        }
      }
      entry.name = typeof entry.name === 'string' && entry.name.trim() !== '' ? entry.name.trim() : id
      models[id] = entry
    }
    return models
  }

  const providerKeyView = (id, credentials, fallback = false) => ({
    configured: credentials.some((entry) => entry?.integrationID === id) || fallback,
    writable: true,
  })

  function customProviderTemplate() {
    return {
      id: '',
      name: '',
      family: 'pi-ai',
      declared: true,
      custom: true,
      isNew: true,
      writable: true,
      removable: false,
      key: { configured: false, writable: true },
      env: [],
      fields: ['displayName', 'baseURL', 'api', 'key', 'models'],
      displayName: { value: '', placeholder: '' },
      baseURL: { value: '', placeholder: 'https://gateway.example/v1', env: [] },
      api: { value: PROVIDER_PROTOCOLS[0], choices: [...PROVIDER_PROTOCOLS] },
      models: { user: null, overrides: null, inherited: [], installed: [], served: [], defaults: { ...PROVIDER_DEFAULTS }, reasoningLevels: [...PROVIDER_REASONING], levelsOnly: false, listable: true, hasCatalog: false, maxModels: 500 },
    }
  }

  async function customDetailView(id, source) {
    const entry = source ?? (await rawProviderEntry(id)) ?? (await providerConfigOf(id))
    const models = modelListOf(entry?.models)
    const credentials = await credentialEntries()
    const baseURL = entry?.settings?.baseURL ?? entry?.options?.baseURL ?? ''
    return {
      id,
      name: entry?.name ?? id,
      family: 'pi-ai',
      declared: true,
      custom: true,
      writable: true,
      removable: true,
      key: providerKeyView(id, credentials),
      env: [],
      fields: ['displayName', 'baseURL', 'api', 'key', 'models'],
      displayName: { value: entry?.name ?? id, placeholder: id },
      baseURL: { value: baseURL, placeholder: 'https://gateway.example/v1', env: [] },
      api: { value: PROVIDER_PROTOCOLS[0], choices: [...PROVIDER_PROTOCOLS] },
      models: { user: models, overrides: null, inherited: [], installed: [], served: models, defaults: { ...PROVIDER_DEFAULTS }, reasoningLevels: [...PROVIDER_REASONING], levelsOnly: false, listable: true, hasCatalog: false, maxModels: 500 },
    }
  }

  function presetDetailView(preset) {
    const models = preset.models.map((id) => ({ id, name: id }))
    return {
      id: preset.id,
      name: preset.name,
      family: 'pi-ai',
      declared: true,
      isNew: true,
      preset: true,
      writable: true,
      removable: false,
      key: { configured: false, writable: true },
      env: [],
      fields: ['displayName', 'baseURL', 'api', 'key', 'models'],
      displayName: { value: preset.name, placeholder: preset.name },
      baseURL: { value: preset.baseURL, placeholder: preset.baseURL, env: [] },
      api: { value: PROVIDER_PROTOCOLS[0], choices: [...PROVIDER_PROTOCOLS] },
      models: { user: models, overrides: null, inherited: [], installed: [], served: [], defaults: { ...PROVIDER_DEFAULTS }, reasoningLevels: [...PROVIDER_REASONING], levelsOnly: false, listable: true, hasCatalog: false, maxModels: 500 },
    }
  }

  async function providersView() {
    const documents = await configDocs()
    const rawEntries = await rawProviderEntries()
    const credentials = await credentialEntries()
    const byProvider = new Map()
    const configuredIds = new Set()
    for (const document of documents) {
      for (const [id, provider] of Object.entries(document?.info?.providers ?? {})) {
        configuredIds.add(id)
        const models = chatModelsOf(id, provider)
        if (models.length === 0) continue
        const custom = provider?.package !== undefined || rawEntries[id] !== undefined
        const known = byProvider.get(id)
        if (known !== undefined) {
          const seen = new Set(known.models.map((model) => model.id))
          known.models.push(...models.filter((model) => !seen.has(model.id)))
          continue
        }
        // opencode only lists a provider it can serve, so the presence of models is the
        // proof that it is authorised (a stored key, an account, or the environment).
        byProvider.set(id, {
          id,
          name: provider?.name ?? rawEntries[id]?.name ?? id,
          models,
          key: custom ? providerKeyView(id, credentials) : { configured: true, writable: false },
          custom,
          removable: custom,
        })
      }
    }
    const providers = [...byProvider.values()].sort((a, b) => a.name.localeCompare(b.name))
    const addable = PROVIDER_PRESETS
      .filter((preset) => !configuredIds.has(preset.id) && !byProvider.has(preset.id))
      .map((preset) => ({ id: preset.id, name: preset.name, preset: true }))
    return { available: true, providers, addable, protocols: [...PROVIDER_PROTOCOLS] }
  }

  async function credentialEntries() {
    const raw = await opencode.request('/credential').catch(() => [])
    return Array.isArray(raw) ? raw : (raw?.data ?? [])
  }

  async function saveProviderKey(provider, key) {
    if (provider === '' || key === '') return false
    const body = { integrationID: provider, label: 'API key', value: { type: 'key', key }, activate: true }
    try {
      await opencode.request('/credential', { method: 'POST', body })
      return true
    } catch {
      // A connection already exists for this integration; replace it.
      for (const entry of await credentialEntries()) {
        if (entry?.integrationID !== provider) continue
        await opencode.request('/credential/' + encodeURIComponent(entry.id), { method: 'DELETE' }).catch(() => {})
      }
      await opencode.request('/credential', { method: 'POST', body })
      return true
    }
  }

  async function removeProviderKey(provider) {
    for (const entry of await credentialEntries()) {
      if (entry?.integrationID !== provider) continue
      await opencode.request('/credential/' + encodeURIComponent(entry.id), { method: 'DELETE' }).catch(() => {})
    }
  }
  // The bot speaks through its opencode session's model; mirror it into the roster so
  // the UI does not show its "pick a model" onboarding card. A session that never
  // switched keeps its model only on the messages it produced.
  async function mainModel() {
    const main = team.main()
    if (!main) return undefined
    // A model the user picked in the UI wins over whatever the session last used.
    if (typeof main.model === 'string' && main.model !== '') return main.model
    const session = await opencode.getSession(main.sessionId).catch(() => undefined)
    if (session?.model) return session.model
    const page = await opencode.listMessages(main.sessionId, '?limit=20&order=desc').catch(() => undefined)
    return (page?.data ?? []).find((message) => message?.type === 'assistant' && message.model)?.model
  }

  // DS Bot keys the roster on the model catalog too, so a catalog that fills in after
  // boot makes its next pull replace an empty model picker.
  const modelsSignature = (models, model) => {
    const ref = modelRefOf(model) ?? 'none'
    const catalogKey = (Array.isArray(models) ? models : [])
      .map((entry) => `${entry?.ref ?? ''}${entry?.needsKey ? '!' : ''}`)
      .join(',')
    return `${catalogKey}|${ref}`
  }

  const handlers = new Map([
    ['state', async () => {
      await team.ensure()
      const main = team.main()
      if (main) {
        await approvals.sync(main.sessionId)
        await forms.sync(main.sessionId)
      }
      const models = catalog.peek()
      let model = await mainModel()

      // A fresh Bot has no model of its own. Without one the UI shows its "pick a model"
      // onboarding and never the composer's normal state, so adopt the first served model
      // and switch the session with it.
      if (model === undefined && models.length > 0) {
        model = models[0].ref
        const main = team.main()
        if (main) {
          const slash = model.indexOf('/')
          if (slash > 0) {
            await opencode.switchModel(main.sessionId, {
              providerID: model.slice(0, slash),
              modelID: model.slice(slash + 1),
            }).catch((error) => {
              ctx.log('warn', 'default model switch failed', { message: error?.message, model })
            })
          }
          main.model = model
          team.save()
        }
      }

      const state = buildState(team, { model, models, approvals: approvals.view(), questions: forms.view(), sideChats: side.view() })
      state.modelsKey = modelsSignature(models, model)
      return state
    }],

    ['chat', async (body) => {
      await team.ensure()
      const bot = resolveBot(body.botId)
      if (!bot) throw Object.assign(new Error('Unknown Bot'), { code: 'bot/not-found' })
      const view = await ctx.history.view(bot.sessionId)
      return {
        sessionId: bot.sessionId,
        items: view.items,
        cursor: null,
      }
    }],

    // Earlier history in DS Bot is a page of an older part: a Bot's chat is one session per
    // part, and the window the follow stream carries is always the newest part. The cursor
    // is { part: index } into the Bot's parts, oldest first.
    ['earlier', async (body) => {
      await team.ensure()
      const bot = resolveBot(body.sessionId) ?? team.main()
      if (!bot) return { items: [], btw: [], cursor: null }
      const parts = Array.isArray(bot.parts) && bot.parts.length > 0 ? bot.parts : [bot.sessionId]
      const current = Math.max(0, parts.indexOf(body.sessionId) >= 0 ? parts.indexOf(body.sessionId) : parts.length - 1)
      const requested = Number.isInteger(body.cursor?.part) ? body.cursor.part : current - 1
      if (requested < 0 || requested >= parts.length) return { items: [], btw: [], cursor: null }
      const view = await ctx.history.view(parts[requested]).catch(() => null)
      if (view === null) return { items: [], btw: [], cursor: null }
      return {
        partIndex: requested,
        items: view.items,
        btw: [],
        cursor: requested > 0 ? { part: requested - 1 } : null,
      }
    }],

    ['send', async (body) => {
      await team.ensure()
      const bot = resolveBot(body.botId)
      let sessionId = typeof body.sessionId === 'string' && body.sessionId !== ''
        ? body.sessionId
        : bot?.sessionId
      // A group chat is addressed by its own id; its rows and members are the engine's.
      const room = rooms.roomOf(sessionId)
      if (room !== undefined) {
        const reply = String(body.text ?? '').trim()
        if (reply === '') return fail('Nothing to send', 'bot/invalid')
        rooms.start(room.id, reply)
        return { sessionId: room.id, messageId: null }
      }
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (!sessionId) return fail('No session to send to', 'bot/not-found')
      const hasAttachments = (Array.isArray(body.images) && body.images.length > 0)
        || (Array.isArray(body.files) && body.files.length > 0)
      if (text === '' && !hasAttachments) return fail('Nothing to send', 'bot/invalid')

      // Attachments arrive as staged ids (see domain/staged.mjs); opencode wants file
      // URIs on the prompt, so resolve them now and release them once it accepts.
      const imageIds = Array.isArray(body.images) ? body.images.map(String) : []
      const fileIds = Array.isArray(body.files) ? body.files.map(String) : []
      const attached = []
      for (const id of [...imageIds, ...fileIds]) {
        const entry = staged.get(id)
        if (entry === undefined) return fail('A file did not arrive. Send it again.', 'bot/stale')
        attached.push(entry)
      }

      // A leading /name that names an opencode skill activates it before the prompt.
      if (text.startsWith('/')) {
        const token = /^\/([^\s]+)/.exec(text)?.[1]
        if (token !== undefined) {
          const raw = await opencode.request('/skill').catch(() => undefined)
          const list = Array.isArray(raw) ? raw : (raw?.data ?? [])
          const skill = (Array.isArray(list) ? list : []).find((entry) => entry?.name === token || entry?.id === token)
          if (skill?.id !== undefined && skill.id !== '') {
            await opencode.activateSkill(sessionId, { id: String(skill.id) }).catch((error) => {
              ctx.log('warn', 'skill activation failed', { sessionId, skill: token, message: error?.message })
            })
          }
        }
      }
      const prompt = { text }
      if (attached.length > 0) prompt.files = attached.map((entry) => staged.promptFile(entry))
      if (typeof body.requestId === 'string' && body.requestId !== '') prompt.id = promptMessageId(body.requestId)
      const answer = await opencode.prompt(sessionId, prompt)
      for (const entry of attached) void staged.release(entry.id)
      return { sessionId, messageId: answer?.data?.id ?? null }
    }],

    ['stop-chat', async (body) => {
      const room = rooms.roomOf(body.botId ?? body.sessionId)
      if (room !== undefined) return { interrupted: rooms.stop(room.id) }
      const bot = resolveBot(body.botId)
      if (!bot) return { interrupted: false }
      const answer = await opencode.interrupt(bot.sessionId)
      return { interrupted: answer?.interrupted !== false }
    }],

    ['approval-answer', async (body) => {
      const target = approvals.answer(body.id, body.choice)
      if (target === undefined) return fail('This approval is no longer open', 'bot/stale')
      await opencode.replyPermission(target.sessionId, target.requestId, target.decision)
      approvals.drop(body.id)
      ctx.feed.emit('live', { key: `approvals-${Date.now()}` })
      return true
    }],

    ['answer-question', async (body) => {
      const target = forms.answer(body.questionId, body.answer)
      if (target === undefined) return fail('This question is no longer open', 'bot/stale')
      await opencode.replyForm(target.sessionId, target.formId, target.answer)
      forms.drop(target.formId)
      team.save()
      ctx.feed.emit('live', { key: `forms-${Date.now()}` })
      return true
    }],

    ['dismiss-question', async (body) => {
      const entry = forms.bySession(String(body.sessionId ?? ''))
      if (entry === undefined) return true
      await opencode.cancelForm(entry.sessionId, entry.id).catch(() => {})
      forms.drop(entry.id)
      team.save()
      ctx.feed.emit('live', { key: `forms-${Date.now()}` })
      return true
    }],

    ['models', async () => {
      await team.ensure()
      // Must match `state.modelsKey`, or the UI re-pulls state forever.
      const model = await mainModel()
      return { modelsKey: modelsSignature(catalog.peek(), model) }
    }],
    // The reasoning levels opencode advertises for a model (its `variants`), which is
    // what the composer's effort picker shows.
    ['efforts', async (body) => {
      const ref = typeof body.ref === 'string' ? body.ref : ''
      const entry = catalog.peek().find((model) => model.ref === ref)
      return { efforts: effortList(entry?.efforts) }
    }],
    ['notices', async () => ({ notices: [] })],

    ['create-room', async (body) => rooms.create({
      members: Array.isArray(body.members) ? body.members : [],
      name: typeof body.name === 'string' ? body.name : '',
      mode: body.mode,
      admin: body.admin,
      avatar: body.avatar,
      sectionId: body.sectionId,
    })],

    ['update-room', async (body) => {
      const room = rooms.update(String(body.id ?? body.roomId ?? ''), body)
      return room ?? fail('Unknown group chat', 'bot/not-found')
    }],

    ['delete-room', async (body) => ({ deleted: rooms.remove(String(body.id ?? body.roomId ?? '')) })],

    // The group transcript reads through room-chat; posting goes through send (which
    // accepts a room id). Items are the same rows group-rows returns.
    ['room-chat', async (body) => {
      const room = rooms.roomOf(body.roomId ?? body.id)
      if (room === undefined) return fail('Unknown group chat', 'bot/not-found')
      if (typeof body.text === 'string' && body.text.trim() !== '') {
        rooms.start(room.id, body.text.trim())
      }
      return { items: rooms.rows(room.id, {}).rows, cursor: null }
    }],

    ['group-rows', async (body) => rooms.rows(body.roomId ?? body.id, {
      from: Number.isInteger(body.from) ? body.from : 0,
      to: Number.isInteger(body.to) ? body.to : undefined,
    })],

    ['room-todo', async (body) => {
      const room = rooms.todo(body.roomId ?? body.id, {
        id: typeof body.id === 'string' ? body.id : undefined,
        text: typeof body.text === 'string' ? body.text : undefined,
        done: typeof body.done === 'boolean' ? body.done : undefined,
        action: typeof body.action === 'string' ? body.action : undefined,
      })
      if (room === undefined) return fail('Unknown group chat', 'bot/not-found')
      return Array.isArray(room.todos) ? room.todos : []
    }],

    ['group-search', async (body) => rooms.search(body.roomId ?? body.id, {
      query: typeof body.query === 'string' ? body.query : '',
      before: Number.isInteger(body.before) ? body.before : undefined,
      offset: Number.isInteger(body.offset) ? body.offset : 0,
    })],

    ['room-progress', async (body) => {
      const view = rooms.rows(body.roomId ?? body.id, {})
      if (view.rows.length === 0 && view.active !== true) return []
      return [{ callId: String(body.roomId ?? body.id ?? ''), replies: view.rows, speaking: view.speaking ?? [] }]
    }],

    ['stop-room-work', async (body) => ({ stopped: rooms.stop(body.roomId ?? body.id) })],

    ['stop-member-work', async (body) => ({ stopped: rooms.stop(body.roomId ?? body.id, body.botId) })],
    ['command-list', async () => {
      const raw = await opencode.commands().catch(() => undefined)
      const list = Array.isArray(raw) ? raw : (raw?.data ?? [])
      return {
        commands: list.map((entry) => ({
          name: String(entry.name ?? ''),
          description: String(entry.description ?? ''),
          ...(entry.agent ? { agent: entry.agent } : {}),
        })).filter((entry) => entry.name !== ''),
      }
    }],

    ['command-run', async (body) => {
      await team.ensure()
      const sessionId = typeof body.sessionId === 'string' && body.sessionId !== ''
        ? body.sessionId
        : team.main()?.sessionId
      if (sessionId === undefined) return fail('No session to run in', 'bot/not-found')
      const name = String(body.name ?? '').trim()
      if (name === '') return fail('Missing command name', 'bot/invalid')
      const answer = await opencode.runCommand(sessionId, { name, text: String(body.text ?? '') })
      return { ran: true, messageId: answer?.data?.id ?? null }
    }],

    ['agent-list', async () => {
      const raw = await opencode.agents().catch(() => undefined)
      const list = Array.isArray(raw) ? raw : (raw?.data ?? [])
      return {
        agents: list.map((entry) => ({
          id: String(entry.id ?? ''),
          name: String(entry.name ?? entry.id ?? ''),
          description: String(entry.description ?? ''),
          ...(entry.mode ? { mode: entry.mode } : {}),
        })).filter((entry) => entry.id !== ''),
      }
    }],

    ['agent-set', async (body) => {
      await team.ensure()
      const sessionId = typeof body.sessionId === 'string' && body.sessionId !== ''
        ? body.sessionId
        : team.main()?.sessionId
      if (sessionId === undefined) return fail('No session to switch', 'bot/not-found')
      const agent = String(body.agent ?? '').trim()
      if (agent === '') return fail('Missing agent', 'bot/invalid')
      await opencode.setAgent(sessionId, agent)
      return { agent }
    }],

    // Undo the last user turn: stage a revert at its message and commit it. File changes
    // are kept unless the caller asks for them (files: true).
    ['session-revert', async (body) => {
      await team.ensure()
      const sessionId = typeof body.sessionId === 'string' && body.sessionId !== ''
        ? body.sessionId
        : team.main()?.sessionId
      if (sessionId === undefined) return fail('No session to undo', 'bot/not-found')
      const page = await opencode.listMessages(sessionId, '?limit=60&order=desc').catch(() => undefined)
      const lastUser = (page?.data ?? []).find((message) => message.type === 'user')
      if (lastUser === undefined) return fail('There is no turn to undo', 'bot/stale')
      const stage = () => opencode.stageRevert(sessionId, { messageID: lastUser.id, files: body.files === true })
      try {
        await stage()
      } catch (error) {
        // A reply in flight blocks the boundary; stop it and try once more.
        if (!String(error?.detail ?? '').includes('SessionBusy')) throw error
        await opencode.interrupt(sessionId).catch(() => {})
        await new Promise((resolve) => setTimeout(resolve, 1200))
        await stage()
      }
      await opencode.commitRevert(sessionId)
      return { reverted: true, messageId: lastUser.id }
    }],

    ['session-compact', async (body) => {
      await team.ensure()
      const sessionId = typeof body.sessionId === 'string' && body.sessionId !== ''
        ? body.sessionId
        : team.main()?.sessionId
      if (sessionId === undefined) return fail('No session to compact', 'bot/not-found')
      await opencode.compactSession(sessionId, {})
      return { queued: true }
    }],

    // What the session changed in its workspace, straight from opencode's diff.
    ['session-diff', async (body) => {
      await team.ensure()
      const sessionId = typeof body.sessionId === 'string' && body.sessionId !== ''
        ? body.sessionId
        : team.main()?.sessionId
      if (sessionId === undefined) return { sessionId: null, files: [] }
      const raw = await opencode.sessionDiff(sessionId).catch(() => undefined)
      const list = Array.isArray(raw) ? raw : (raw?.data ?? [])
      return {
        sessionId,
        files: list.map((entry) => ({
          file: entry.file,
          additions: entry.additions ?? 0,
          deletions: entry.deletions ?? 0,
          status: entry.status ?? 'modified',
          patch: typeof entry.patch === 'string' ? entry.patch : '',
        })),
      }
    }],

    ['usage-limits', async () => {
      const raw = await opencode.request('/experimental/usage/limits').catch(() => undefined)
      const data = raw?.data ?? raw
      if (data === undefined || data === null) return fail('opencode did not return limits', 'bot/unavailable')
      const go = data.go ?? {}
      const window = (entry) => ({
        percent: typeof entry?.percent === 'number' ? entry.percent : 0,
        limited: entry?.limited === true,
        ...(Number.isInteger(entry?.resetsAt) ? { resetsAt: entry.resetsAt } : {}),
      })
      return {
        workspace: { name: data.workspace?.name ?? '', usageURL: data.workspace?.usageURL ?? '' },
        go: {
          rolling: window(go.rolling),
          weekly: window(go.weekly),
          monthly: window(go.monthly),
        },
      }
    }],

    ['skill-list', async () => {
      const raw = await opencode.request('/skill').catch(() => undefined)
      const list = Array.isArray(raw) ? raw : (raw?.data ?? [])
      return { skills: list.map((entry) => ({ id: String(entry.id ?? ''), name: String(entry.name ?? entry.id ?? ''), description: String(entry.description ?? '') })).filter((entry) => entry.id !== '') }
    }],

    ['mcp-list', async () => ({ servers: await mcpServerList(opencode) })],
    ['mcp-save', async (body) => {
      const { name, config } = mcpConfigOf(body ?? {})
      await opencode.request('/experimental/mcp/' + encodeURIComponent(name), { method: 'PUT', body: { config } })
      return { servers: await mcpServerList(opencode) }
    }],
    ['mcp-delete', async (body) => {
      const name = String(body?.name ?? body?.id ?? '').trim()
      if (name === '') return fail('Missing MCP server name', 'bot/invalid')
      await opencode.request('/experimental/mcp/' + encodeURIComponent(name), { method: 'DELETE' })
      return { servers: await mcpServerList(opencode) }
    }],
    ['mcp-connect', async (body) => {
      const name = String(body?.name ?? body?.id ?? '').trim()
      if (name === '') return fail('Missing MCP server name', 'bot/invalid')
      await opencode.request('/experimental/mcp/' + encodeURIComponent(name) + '/connect', { method: 'POST' })
      return { servers: await mcpServerList(opencode) }
    }],
    ['mcp-disconnect', async (body) => {
      const name = String(body?.name ?? body?.id ?? '').trim()
      if (name === '') return fail('Missing MCP server name', 'bot/invalid')
      await opencode.request('/experimental/mcp/' + encodeURIComponent(name) + '/disconnect', { method: 'POST' })
      return { servers: await mcpServerList(opencode) }
    }],

    // Usage across every session opencode has, from its own stats endpoint: the numbers
    // are counts, not a ledger, so they are shown as a summary instead of an hourly chart.
    ['usage-summary', async () => {
      const raw = await opencode.request('/experimental/session/stats').catch(() => undefined)
      const data = raw?.data ?? raw
      if (data === undefined || data === null) return fail('opencode did not return usage', 'bot/unavailable')
      const tokens = data.tokens ?? {}
      const cache = tokens.cache ?? {}
      return {
        range: data.range ?? null,
        sessions: data.sessions ?? 0,
        prompts: data.prompts ?? 0,
        steps: data.steps ?? 0,
        activeDays: data.activeDays ?? 0,
        streak: data.streak ?? 0,
        cost: typeof data.cost === 'number' ? data.cost : 0,
        activity: Array.isArray(data.activity) ? data.activity.slice(-14).map((entry) => ({ date: entry.date, steps: entry.steps ?? 0 })) : [],
        tokens: {
          input: tokens.input ?? 0,
          output: tokens.output ?? 0,
          reasoning: tokens.reasoning ?? 0,
          cacheRead: cache.read ?? 0,
          cacheWrite: cache.write ?? 0,
        },
      }
    }],

    ['terminal-open', async (body) => {
      let session
      try {
        session = terminals.open({
          sessionId: body.sessionId,
          cols: body.cols,
          rows: body.rows,
          shell: typeof body.shell === 'string' && body.shell !== '' ? body.shell : undefined,
          root: typeof body.root === 'string' ? body.root : undefined,
        })
      } catch (error) {
        if (error?.code === 'terminal/unsupported') return fail(error.message, 'bot/unsupported')
        throw error
      }
      return session ?? fail('The terminal could not be started', 'bot/unavailable')
    }],
    // The workspace panel reads the list directly as an array and merges by id.
    ['terminal-list', async (body) => terminals.list({
      sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
      positions: body.positions !== null && typeof body.positions === 'object' ? body.positions : {},
    })],
    ['terminal-read', async (body) => terminals.read(body.id, { after: Number.isInteger(body.after) ? body.after : 0 })],
    ['terminal-input', async (body) => ({ written: terminals.input(body.id, body.data) })],
    ['terminal-resize', async (body) => ({ resized: terminals.resize(body.id, body.cols, body.rows) })],
    ['terminal-rename', async (body) => terminals.rename(body.id, body.title) ?? fail('Unknown terminal', 'bot/not-found')],
    ['terminal-clear', async (body) => terminals.clear(body.id) ?? fail('Unknown terminal', 'bot/not-found')],
    ['terminal-close', async (body) => ({ closed: terminals.close(body.id) })],
    ['terminal-shells', async () => ({ shells: terminals.shells() })],

    // Usage recorded since this engine started (the ledger cannot look further back).
    ['usage-sample', async () => ({ recorded: (await usage.sample()) !== undefined })],

    ['usage-hourly', async (body) => ({
      hours: await usage.hourly({ hours: Number.isInteger(body.hours) ? body.hours : 24 }),
    })],

    // The bottom drawer's command line: one command per line, run in the Bot's folder.
    ['terminal-run', async (body) => {
      const command = String(body.command ?? '').trim()
      if (command === '') return { output: '', code: 0 }
      const cwd = workspace.root(body.sessionId)
      const result = await new Promise((resolve) => {
        exec(command, { cwd, timeout: 60_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
          resolve({
            output: String(stdout ?? '') + String(stderr ?? ''),
            code: typeof error?.code === 'number' ? error.code : 0,
            ...(error?.killed ? { timeout: true } : {}),
          })
        })
      })
      return result
    }],

    ['workspace-list', async (body) => workspace.list({
      sessionId: body.sessionId,
      path: typeof body.path === 'string' ? body.path : '',
      includeHidden: body.includeHidden === true,
      offset: Number.isInteger(body.offset) ? body.offset : 0,
      root: typeof body.root === 'string' ? body.root : undefined,
    })],

    ['workspace-read', async (body) => workspace.read({
      sessionId: body.sessionId,
      path: typeof body.path === 'string' ? body.path : '',
      offset: Number.isInteger(body.offset) ? body.offset : 0,
      byteLimit: Number.isInteger(body.byteLimit) ? body.byteLimit : undefined,
      root: typeof body.root === 'string' ? body.root : undefined,
    })],

    ['workspace-search', async (body) => workspace.search({
      sessionId: body.sessionId,
      query: typeof body.query === 'string' ? body.query : '',
      root: typeof body.root === 'string' ? body.root : undefined,
      includeHidden: body.includeHidden === true,
      respectGitignore: body.respectGitignore !== false,
    })],

    ['workspace-watch', async () => workspace.watch()],
    ['workspace-unwatch', async () => workspace.unwatch()],

    // The panel's "open" actions belong to the desktop shell (reveal in Finder, open in
    // an editor). Answer success so the click settles; nothing else to do here.
    ['workspace-open', async (body) => ({ path: String(body.path ?? '') })],
    ['autostart-get', async () => autostart.status()],
    ['autostart-set', async (body) => autostart.set(body?.enabled === true)],

    ['settings-get', async () => update.settings()],
    ['settings-set', async (body) => update.saveSettings(body ?? {})],

    // A manual check from the About page; the launcher also stages updates on its own.
    ['update-check', async () => update.check()],

    ['providers', async () => providersView()],

    ['provider-detail', async (body) => {
      if (body.custom === true) return customProviderTemplate()
      const id = String(body.provider ?? '')
      const raw = await rawProviderEntry(id)
      const configured = await providerConfigOf(id)
      if (raw !== undefined || configured?.package !== undefined) return customDetailView(id, raw ?? configured)
      const preset = PROVIDER_PRESETS.find((entry) => entry.id === id)
      if (preset !== undefined) return presetDetailView(preset)
      const view = await providersView()
      const provider = view.providers.find((entry) => entry.id === id)
      if (provider === undefined) {
        return {
          id,
          displayName: { value: id },
          baseURL: { value: '' },
          api: { value: '', choices: [] },
          models: { user: [] },
          key: { configured: false },
          fields: ['key'],
        }
      }
      const served = provider.models.map((model) => ({ id: model.id, ref: model.ref, name: model.name }))
      return {
        id: provider.id,
        name: provider.name,
        family: null,
        declared: false,
        writable: false,
        removable: false,
        displayName: { value: provider.name },
        baseURL: { value: configured?.settings?.baseURL ?? configured?.options?.baseURL ?? '' },
        api: { value: '', choices: [] },
        models: { user: provider.models.map((model) => model.id), overrides: null, inherited: [], installed: [], served, defaults: { ...PROVIDER_DEFAULTS }, reasoningLevels: [], levelsOnly: false, listable: false, hasCatalog: false, maxModels: 500 },
        key: provider.key,
        fields: ['key'],
      }
    }],

    ['provider-key', async (body) => {
      const provider = String(body.provider ?? '')
      if (body.value === null) await removeProviderKey(provider)
      else await saveProviderKey(provider, String(body.value ?? '').trim())
      catalog.invalidate?.()
      return providersView()
    }],

    ['provider-add', async (body) => {
      const provider = String(body.provider ?? '').trim()
      const idOk = /^[a-z0-9][a-z0-9._-]*$/i.test(provider)
      if (!idOk) return fail('Use letters, numbers, dots, dashes or underscores for the provider id', 'bot/invalid')
      const config = body.config !== null && typeof body.config === 'object' && !Array.isArray(body.config) ? body.config : {}
      const preset = PROVIDER_PRESETS.find((entry) => entry.id === provider)
      const name = String(body.name ?? config.displayName ?? preset?.name ?? provider).trim() || provider
      const baseURL = String(body.baseURL ?? config.baseURL ?? preset?.baseURL ?? '').trim()
      if (baseURL === '') return fail('Enter the endpoint URL', 'bot/invalid')
      const api = String(body.api ?? config.api ?? PROVIDER_PROTOCOLS[0]).trim() || PROVIDER_PROTOCOLS[0]
      if (!PROVIDER_PROTOCOLS.includes(api)) return fail('Only OpenAI Chat Completions is supported', 'bot/invalid')
      const rawModels = Array.isArray(body.models) ? body.models : (Array.isArray(config.models) ? config.models : (preset?.models?.map((id) => ({ id, name: id })) ?? []))
      const models = modelEntriesOf(rawModels)
      if (Object.keys(models).length === 0) return fail('Add at least one model', 'bot/invalid')
      const entry = {
        name,
        package: 'aisdk:@ai-sdk/openai-compatible',
        settings: { baseURL },
        models,
      }
      const saved = await writeProviderConfig(provider, entry)
      if (!saved.ok) return fail(saved.error, 'bot/invalid')
      const key = typeof body.key === 'string' ? body.key.trim() : ''
      if (key !== '' && !(await saveProviderKey(provider, key))) {
        return fail('The provider was added but the key could not be saved', 'bot/invalid')
      }
      return providersView()
    }],

    ['provider-save', async (body) => {
      const provider = String(body.provider ?? body.id ?? '')
      const patch = body.patch ?? {}
      const raw = await rawProviderEntry(provider)
      const configured = await providerConfigOf(provider)
      if (raw !== undefined || configured?.package !== undefined) {
        const base = raw ?? { name: configured?.name ?? provider, package: 'aisdk:@ai-sdk/openai-compatible', settings: { baseURL: configured?.settings?.baseURL ?? configured?.options?.baseURL ?? '' }, models: configured?.models ?? {} }
        let baseURL = base.settings?.baseURL ?? base.options?.baseURL ?? ''
        let name = base.name ?? configured?.name ?? provider
        let models = { ...(base.models ?? {}) }
        if (patch && typeof patch === 'object') {
          if (typeof patch.displayName === 'string' && patch.displayName.trim() !== '') name = patch.displayName.trim()
          if (typeof patch.baseURL === 'string') baseURL = patch.baseURL.trim()
          if (patch.baseURL === null) baseURL = ''
          if (typeof patch.api === 'string' && patch.api !== '' && !PROVIDER_PROTOCOLS.includes(patch.api)) {
            return fail('Only OpenAI Chat Completions is supported', 'bot/invalid')
          }
          if (Array.isArray(patch.models)) {
            models = modelEntriesOf(patch.models)
            if (Object.keys(models).length === 0) return fail('Add at least one model', 'bot/invalid')
          } else if (patch.models === null) {
            return fail('Add at least one model', 'bot/invalid')
          }
        }
        if (baseURL === '') return fail('Enter the endpoint URL', 'bot/invalid')
        const entry = { ...base, name, package: 'aisdk:@ai-sdk/openai-compatible' }
        delete entry.options
        entry.settings = { ...(base.settings ?? {}), baseURL }
        if (Object.keys(models).length > 0) entry.models = models
        else delete entry.models
        const saved = await writeProviderConfig(provider, entry)
        if (!saved.ok) return fail(saved.error, 'bot/invalid')
        if (body.key === null) await removeProviderKey(provider)
        else if (typeof body.key === 'string' && body.key.trim() !== '') await saveProviderKey(provider, body.key.trim())
        catalog.invalidate?.()
        return customDetailView(provider, entry)
      }
      if (patch !== null && typeof patch === 'object' && Object.keys(patch).length > 0) {
        return fail('This provider is managed outside OC Bot; only its key can be changed', 'bot/invalid')
      }
      if (body.key === null) await removeProviderKey(provider)
      else if (typeof body.key === 'string' && body.key.trim() !== '') {
        if (!(await saveProviderKey(provider, body.key.trim()))) return fail('This key could not be saved', 'bot/invalid')
      }
      catalog.invalidate?.()
      const view = await providersView()
      const providerView = view.providers.find((entry) => entry.id === provider)
      return {
        id: provider,
        displayName: { value: providerView?.name ?? provider },
        baseURL: { value: '' },
        api: { value: '', choices: [] },
        models: { user: (providerView?.models ?? []).map((model) => model.id) },
        key: providerView?.key ?? { configured: false },
        fields: ['key'],
      }
    }],

    ['provider-remove', async (body) => {
      const provider = String(body.provider ?? '')
      const raw = await rawProviderEntry(provider)
      const configured = await providerConfigOf(provider)
      if (raw !== undefined || configured?.package !== undefined) {
        const saved = await writeProviderConfig(provider, null)
        if (!saved.ok) return fail(saved.error, 'bot/invalid')
      }
      await removeProviderKey(provider)
      catalog.invalidate?.()
      return providersView()
    }],

    // What an OpenAI-compatible endpoint lists, for the model picker under a custom provider.
    ['provider-models', async (body) => {
      const baseURL = typeof body.baseURL === 'string' ? body.baseURL.trim() : ''
      if (baseURL !== '') {
        const url = baseURL.replace(/\/+$/, '') + '/models'
        try {
          const headers = { accept: 'application/json' }
          if (typeof body.key === 'string' && body.key.trim() !== '') headers.authorization = 'Bearer ' + body.key.trim()
          const response = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) })
          if (!response.ok) return fail('The endpoint answered HTTP ' + response.status, 'bot/invalid')
          const json = await response.json().catch(() => ({}))
          const rows = Array.isArray(json?.data) ? json.data : (Array.isArray(json?.models) ? json.models : [])
          return rows
            .map((row) => (typeof row === 'string' ? { id: row, name: row } : { id: String(row?.id ?? row?.name ?? ''), name: String(row?.name ?? row?.id ?? '') }))
            .filter((row) => row.id !== '')
        } catch (error) {
          return fail(error?.message ?? 'Could not reach the endpoint', 'bot/invalid')
        }
      }
      const provider = String(body.provider ?? '')
      if (provider !== '') {
        const configured = await providerConfigOf(provider)
        if (configured !== undefined) {
          return Object.entries(configured.models ?? {}).map(([id, model]) => ({ id, name: model?.name ?? id }))
        }
        const view = await providersView()
        const found = view.providers.find((entry) => entry.id === provider)
        return (found?.models ?? []).map((model) => ({ id: model.id, name: model.name }))
      }
      return []
    }],

    ['stage-image', async (body) => {
      const entry = await staged.stageImage({
        data: body.data,
        mediaType: typeof body.mediaType === 'string' ? body.mediaType : '',
        name: typeof body.name === 'string' ? body.name : '',
      })
      if (entry === undefined) return fail('This is not an image OC Bot can send', 'bot/invalid')
      return { id: entry.id }
    }],

    ['stage-file', async (body) => {
      const name = typeof body.name === 'string' ? body.name : ''
      if (name.trim() === '' || typeof body.data !== 'string') {
        return fail('This is not a file OC Bot can send', 'bot/invalid')
      }
      const entry = await staged.stageFile({
        data: body.data,
        mediaType: typeof body.mediaType === 'string' ? body.mediaType : '',
        name,
      })
      if (entry === undefined) return fail('This file is too large to send (max 16 MB)', 'bot/refused')
      return { id: entry.id }
    }],

    ['file-text', async (body) => {
      const id = typeof body.file?.attachmentId === 'string' ? body.file.attachmentId : ''
      const read = await staged.text(id)
      if (read === undefined) return fail('This file cannot be read here', 'bot/unavailable')
      return read
    }],

    ['create-bot', async (body) => {
      const bot = await team.createBot(body)
      return botView(bot, undefined)
    }],

    ['update-bot', async (body) => {
      const patch = body.patch ?? body
      // The window sends `{ id, ...patch }`; older callers used `botId` plus `patch`.
      const existing = team.bot(String(body.botId ?? body.id ?? ''))
      if (!existing) return fail('Unknown Bot', 'bot/not-found')

      if (patch.effort !== undefined) {
        // A reasoning level is a model variant in opencode, so it travels with the model.
        const model = typeof existing.model === 'string' ? existing.model : ''
        const slash = model.indexOf('/')
        if (slash > 0) {
          await opencode.switchModel(existing.sessionId, {
            providerID: model.slice(0, slash),
            modelID: model.slice(slash + 1),
            variant: typeof patch.effort === 'string' && patch.effort !== '' ? patch.effort : undefined,
          }).catch((error) => {
            ctx.log('warn', 'effort switch failed', { message: error?.message, effort: patch.effort })
          })
        }
        existing.effort = typeof patch.effort === 'string' && patch.effort !== '' ? patch.effort : null
        team.save()
      }

      if (patch.workDir !== undefined) {
        const next = typeof patch.workDir === 'string' ? patch.workDir.trim() : ''
        const target = next === '' ? team.workspace() : next
        const old = existing.workspace
        if (target !== old) {
          let ok = true
          try { await opencode.moveSession(existing.sessionId, target) } catch (error) { ok = false; ctx.log('warn', 'workdir move failed', { message: error?.message }) }
          if (ok) existing.workspace = target
        }
      }

      if (patch.agentPreset !== undefined) {
        const preset = typeof patch.agentPreset === 'string' && patch.agentPreset !== '' ? patch.agentPreset : null
        if (preset === null) delete existing.agentPreset
        else existing.agentPreset = preset
        if (preset !== null && preset !== 'default') {
          await opencode.setAgent(existing.sessionId, preset).catch((error) => {
            ctx.log('warn', 'agent preset switch failed', { message: error?.message, preset })
          })
        }
      }

      if (typeof patch.model === 'string') {
        const slash = patch.model.indexOf('/')
        if (slash > 0) {
          // Switching is a session property in opencode, not just a saved string.
          await opencode.switchModel(existing.sessionId, {
            providerID: patch.model.slice(0, slash),
            modelID: patch.model.slice(slash + 1),
          }).catch((error) => {
            ctx.log('warn', 'model switch failed', { message: error?.message, model: patch.model })
          })
        }
        existing.model = patch.model
      }

      const bot = await team.updateBot(existing.id, patch)
      return botView(bot, patch.model ?? bot.model)
    }],

    ['delete-bot', async (body) => {
      const ok = await team.deleteBot(String(body.botId ?? body.id ?? ''))
      return { deleted: ok }
    }],

    ['new-part', async (body) => {
      const bot = resolveBot(body.botId)
      if (!bot) return fail('Unknown Bot', 'bot/not-found')
      // A part is a fresh session in opencode terms; the old one stays readable.
      const session = await opencode.createSession({ location: { directory: process.env.OCBOT_WORKSPACE || process.cwd() } })
      bot.sessionId = session.id
      bot.parts = [session.id]
      team.save()
      return botView(bot, undefined)
    }],

    ['set-prefs', async (body) => {
      const prefs = team.setPrefs(body ?? {})
      ctx.feed.emit('live', { key: 'prefs-' + Date.now() })
      return prefs
    }],

    // Folders and the team workspace, as the Settings → General and Bot working-folder
    // controls expect: the team root is a path string, folders are remembered extras.
    ['folders', async () => ({
      team: team.workspace(),
      folders: [],
      data: config?.dataDir ?? '',
    })],

    ['team-workspace', async (body) => {
      const clean = String(body.path ?? '').trim()
      if (clean === '') return fail('Choose a folder', 'bot/invalid')
      try {
        const info = await import('node:fs/promises').then((fs) => fs.stat(clean))
        if (!info.isDirectory()) return fail('Not a folder', 'bot/invalid')
      } catch {
        return fail('This folder does not exist', 'bot/invalid')
      }
      const old = team.workspace()
      team.setWorkspace(clean)
      for (const entry of team.state.bots) {
        if (entry.workspace !== old && entry.workspace !== undefined) continue
        entry.workspace = clean
        if (entry.sessionId) await opencode.moveSession(entry.sessionId, clean).catch(() => {})
      }
      if (team.state.bots.length === 0) await team.ensure(clean).catch(() => {})
      team.save()
      ctx.feed.emit('live', { key: 'workspace-' + Date.now() })
      return { team: clean }
    }],

    ['folder-pick', async () => {
      if (process.platform !== 'win32') return undefined
      const script = [
        'Add-Type -AssemblyName System.Windows.Forms',
        '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
        '$d.Description = "Select a folder"',
        'if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.SelectedPath) }',
      ].join('; ')
      return await new Promise((resolve) => {
        exec('powershell.exe -NoProfile -STA -Command "' + script.replaceAll('"', '\\"') + '"', { windowsHide: true, maxBuffer: 64 * 1024 }, (error, stdout) => {
          const picked = String(stdout ?? '').trim().replace(/^"|"$/g, '')
          resolve(error ? undefined : (picked === '' ? undefined : picked))
        })
      })
    }],

    ['folder-mkdir', async (body) => {
      const result = await workspace.mkdir({
        sessionId: body.sessionId,
        path: typeof body.path === 'string' ? body.path : '',
        name: typeof body.name === 'string' ? body.name : '',
      })
      if (result.error !== undefined) return fail(result.error, 'bot/invalid')
      return result
    }],

    ['background-add', async (body) => {
      const result = await backgrounds.add(body.image)
      if (result.error !== undefined) return fail(result.error, 'bot/invalid')
      return result
    }],

    ['background-picture', async (body) => backgrounds.read(String(body.id ?? ''))],

    ['set-chat-background', async (body) => {
      const background = body.background === null ? null : (body.background ?? null)
      if (typeof body.roomId === 'string' && body.roomId !== '') {
        const room = team.setRoomBackground(body.roomId, background)
        if (room === undefined) return fail('Unknown group chat', 'bot/not-found')
      } else {
        const bot = resolveBot(String(body.botId ?? body.id ?? ''))
        if (!bot) return fail('Unknown Bot', 'bot/not-found')
        await team.updateBot(bot.id, { background })
      }
      ctx.feed.emit('live', { key: 'appearance-' + Date.now() })
      return true
    }],

    // Turns, decode speed, cache hits and context pressure for the details drawer.
    ['run-stats', async (body) => {
      await team.ensure()
      const bot = resolveBot(body.botId)
      if (!bot) return fail('Unknown Bot', 'bot/not-found')
      const page = await opencode.listMessages(bot.sessionId, '?limit=200&order=desc').catch(() => undefined)
      const messages = (page?.data ?? []).slice().reverse()
      let turns = 0
      let decodeMs = 0
      let decodeTokens = 0
      let uncachedInputTokens = 0
      let cacheReadTokens = 0
      let cacheWriteTokens = 0
      for (const message of messages) {
        if (message?.type === 'user') { turns += 1; continue }
        const tokens = message?.tokens
        if (message?.type === 'assistant' && tokens && typeof tokens === 'object') {
          uncachedInputTokens += Number(tokens.input ?? 0) || 0
          cacheReadTokens += Number(tokens.cache?.read ?? 0) || 0
          cacheWriteTokens += Number(tokens.cache?.write ?? 0) || 0
          const out = (Number(tokens.output ?? 0) || 0) + (Number(tokens.reasoning ?? 0) || 0)
          decodeTokens += out
          const created = Number(message.time?.created ?? 0)
          const first = Number(message.time?.firstToken ?? created)
          const completed = Number(message.time?.completed ?? message.time?.streamed ?? 0)
          if (completed > first) decodeMs += completed - first
        }
      }
      let contextPressure
      let contextBuckets
      const usage = await opencode.contextUsage(bot.sessionId).catch(() => undefined)
      if (usage?.window && (Number(usage.window.measured) > 0 || Number(usage.window.limit) > 0)) {
        const used = Number(usage.window.measured ?? usage.estimatedTotal ?? 0)
        const limit = Number(usage.window.limit ?? 0)
        if (limit > 0) contextPressure = { pressureTokens: used, projectedTokens: used, contextWindow: limit }
      }
      if (Array.isArray(usage?.buckets)) {
        const buckets = usage.buckets
          .filter((bucket) => bucket && typeof bucket.id === 'string' && Number(bucket.tokens) > 0)
          .map((bucket) => ({ id: bucket.id, tokens: Number(bucket.tokens) || 0, count: Number(bucket.count) || 0 }))
          .sort((a, b) => b.tokens - a.tokens)
        if (buckets.length > 0) contextBuckets = buckets.slice(0, 8)
      }
      const instructionsRaw = await opencode.request('/experimental/session/' + encodeURIComponent(bot.sessionId) + '/instructions/entries').catch(() => undefined)
      const instructionList = Array.isArray(instructionsRaw?.data) ? instructionsRaw.data : (Array.isArray(instructionsRaw) ? instructionsRaw : [])
      const instructions = instructionList
        .filter((entry) => typeof entry?.key === 'string' && entry.key !== '')
        .map((entry) => ({ key: entry.key, value: entry.value }))
      return {
        sessionStats: { turns, decodeMs, decodeTokens },
        tokenUsage: { uncachedInputTokens, cacheReadTokens, cacheWriteTokens },
        ...(contextPressure === undefined ? {} : { contextPressure }),
        ...(contextBuckets === undefined ? {} : { contextBuckets }),
        ...(instructions.length === 0 ? {} : { instructions }),
      }
    }],

    // A markdown image in a reply: resolve it inside the session workspace and return bytes.
    ['markdown-image', async (body) => {
      const bot = resolveBot(String(body.sessionId ?? body.botId ?? ''))
      const result = await workspace.image({
        sessionId: bot?.sessionId ?? (typeof body.sessionId === 'string' ? body.sessionId : ''),
        path: String(body.path ?? ''),
      })
      if (result.error !== undefined) return fail(result.error, 'bot/invalid')
      return result
    }],

    // Delivered files: return the bytes in one response (fileChunks accepts a single part).
    ['file-download', async (body) => {
      const bot = resolveBot(String(body.sessionId ?? body.botId ?? ''))
      const sessionId = bot?.sessionId ?? String(body.sessionId ?? '')
      if (typeof body.path === 'string' && body.path !== '') {
        const result = await workspace.download({ sessionId, path: body.path })
        if (result.error !== undefined) return fail(result.error, 'bot/unavailable')
        return { name: result.name, mime: result.mime, size: result.size, bytes: result.bytes.toString('base64') }
      }
      const attachmentId = typeof body.attachmentId === 'string' ? body.attachmentId : ''
      const match = /^(.+):(\d+)$/.exec(attachmentId)
      if (match !== null && sessionId !== '') {
        const page = await opencode.listMessages(sessionId, '?limit=200&order=desc').catch(() => undefined)
        const message = (page?.data ?? []).find((entry) => entry?.id === match[1])
        const file = Array.isArray(message?.files) ? message.files[Number(match[2])] : undefined
        if (file && typeof file.data === 'string' && file.data !== '') {
          const bytes = Buffer.from(file.data, 'base64')
          return { name: String(file.name ?? 'file'), mime: String(file.mime ?? 'application/octet-stream'), size: bytes.length, bytes: file.data }
        }
      }
      return fail('This file cannot be downloaded here', 'bot/unavailable')
    }],

    // How long the reasoning took in one turn, as the transcript's thought row shows it.
    ['thinking', async (body) => {
      const bot = resolveBot(String(body.sessionId ?? body.botId ?? ''))
      const sessionId = bot?.sessionId ?? String(body.sessionId ?? '')
      if (sessionId === '') return {}
      const turn = Number(body.turn)
      if (!Number.isFinite(turn)) return {}
      const page = await opencode.listMessages(sessionId, '?limit=200&order=desc').catch(() => undefined)
      const messages = (page?.data ?? []).slice().reverse()
      let current = -1
      let ms = 0
      let found = false
      for (const message of messages) {
        if (message?.type === 'user') { current += 1; continue }
        if (current !== turn || message?.type !== 'assistant') continue
        for (const block of Array.isArray(message.content) ? message.content : []) {
          if (block?.type !== 'reasoning') continue
          const start = Number(block.time?.created ?? 0)
          const end = Number(block.time?.completed ?? 0)
          if (start > 0 && end >= start) { ms += end - start; found = true }
        }
      }
      return found ? { ms } : {}
    }],

    ['duplicate-bot', async (body) => {
      await team.ensure()
      const source = team.bot(String(body.id ?? body.botId ?? ''))
      if (!source) return fail('Unknown Bot', 'bot/not-found')
      const directory = source.workspace || team.workspace()
      let session
      try {
        session = await opencode.forkSession(source.sessionId, {})
      } catch {
        session = await opencode.createSession({ location: { directory } })
      }
      if (!session?.id) return fail('opencode could not copy the session', 'bot/unavailable')
      const copy = team.addBot({
        name: typeof body.name === 'string' && body.name !== '' ? body.name : source.name + ' (copy)',
        role: source.role,
        color: source.color,
        sessionId: session.id,
        workspace: directory,
        model: source.model,
        effort: source.effort,
        source: source.id,
      })
      ctx.feed.emit('live', { key: 'bots-' + Date.now() })
      return botView(copy, copy.model)
    }],

    ['set-main', async (body) => {
      const id = String(body.id ?? body.botId ?? '')
      const bot = team.setMain(id)
      if (!bot) return fail('Unknown Bot', 'bot/not-found')
      ctx.feed.emit('live', { key: 'main-' + Date.now() })
      return true
    }],

    ['set-flags', async (body) => {
      const id = String(body.id ?? body.botId ?? '')
      const bot = team.bot(id)
      const room = team.state.rooms.find((entry) => entry.id === id || entry.sessionId === id)
      if (!bot && !room) return fail('Unknown conversation', 'bot/not-found')
      if (bot) {
        const patch = {}
        if (typeof body.pinned === 'boolean') patch.pinned = body.pinned
        if (typeof body.hidden === 'boolean') patch.hidden = body.hidden
        if (body.sectionId !== undefined) sections.moveTo(bot.id, body.sectionId)
        await team.updateBot(bot.id, patch)
        ctx.feed.emit('live', { key: 'flags-' + Date.now() })
        return botView(bot, bot.model)
      }
      if (typeof body.pinned === 'boolean') {
        if (body.pinned) room.pinned = true
        else { delete room.pinned; delete room.pinOrder }
      }
      if (typeof body.hidden === 'boolean') {
        if (body.hidden) room.hidden = true
        else delete room.hidden
      }
      if (body.sectionId !== undefined) sections.moveTo(room.id, body.sectionId)
      team.save()
      ctx.feed.emit('live', { key: 'flags-' + Date.now() })
      return { id: room.id, name: room.name }
    }],
    ['pin-order', async (body) => {
      const entries = [...team.state.bots.filter((entry) => entry.id !== team.state.mainBotId), ...team.state.rooms]
      const pinned = entries.filter((entry) => entry.pinned === true)
      if (Array.isArray(body.ids)) {
        const ids = body.ids.map(String)
        const known = new Set(pinned.map((entry) => entry.id))
        const ordered = [...ids.filter((id) => known.has(id)), ...pinned.map((entry) => entry.id).filter((id) => !ids.includes(id))]
        for (const [index, id] of ordered.entries()) {
          const entry = entries.find((item) => item.id === id)
          if (entry !== undefined) entry.pinOrder = index
        }
      } else if (typeof body.moveId === 'string' && typeof body.targetId === 'string') {
        const move = pinned.find((entry) => entry.id === body.moveId)
        const target = pinned.find((entry) => entry.id === body.targetId)
        if (move !== undefined && target !== undefined) {
          const group = pinned
            .filter((entry) => (entry.sectionId ?? null) === (move.sectionId ?? null))
            .sort((a, b) => (a.pinOrder ?? 0) - (b.pinOrder ?? 0) || (a.createdAt ?? 0) - (b.createdAt ?? 0))
          const list = group.map((entry) => entry.id).filter((id) => id !== move.id)
          const at = list.indexOf(target.id)
          if (at >= 0) list.splice(body.position === 'after' ? at + 1 : at, 0, move.id)
          for (const [index, id] of list.entries()) {
            const entry = entries.find((item) => item.id === id)
            if (entry !== undefined) entry.pinOrder = index
          }
        }
      }
      team.save()
      return true
    }],

    // The DSH settings sections are not this host's; answer empty so the shell settles.
    ['engine-settings-list', async () => ({ sections: [], items: [], preferences: null })],

    // Scheduled tasks live behind opencode automations; the DSH schedule page is not
    // shown in this build, but its background poll still asks for an empty view.
    ['engine-account-state', async () => ({ available: false, view: null })],
    ['engine-account-start', async () => fail('OC Bot does not sign in to a cloud account', 'bot/unsupported')],
    ['engine-account-signin', async () => fail('OC Bot does not sign in to a cloud account', 'bot/unsupported')],
    ['engine-account-signout', async () => ({ available: false, view: null })],
    // DS Bot's native Scheduled tasks panel, mapped onto opencode automations.
    // Local memory store for DS Bot's native Memory panel and Bot/group cards.
    ['memory-view', async (body) => memory.view(body ?? {})],
    ['memory-add', async (body) => memory.add(body ?? {})],
    ['memory-edit', async (body) => memory.edit(body ?? {})],
    ['memory-forget', async (body) => memory.forget(body ?? {})],
    ['memory-pin', async (body) => memory.pin(body ?? {})],
    ['memory-move', async (body) => memory.move(body ?? {})],
    ['memory-layer', async (body) => memory.layer(body ?? {})],
    ['memory-history', async (body) => memory.history(body ?? {})],
    ['memory-restore', async (body) => memory.restore(body ?? {})],
    ['memory-tidy-undo', async (body) => memory.tidyUndo(body ?? {})],
    ['memory-ask', async (body) => memory.ask(body ?? {})],

    // The full Usage page: opencode's totals sampled into an hourly ledger.
    ['usage', async (body) => usage.view({ timeZone: typeof body?.timeZone === 'string' ? body.timeZone.slice(0, 64) : undefined })],

    // Side chats: asides on a Bot's private chat, stored apart from the Session.
    ['side-new', async (body) => side.newChat(body ?? {})],
    ['side-ask', async (body) => side.ask(body ?? {})],
    ['side-cancel', async (body) => side.cancel(body ?? {})],
    ['side-close', async (body) => side.close(body ?? {})],
    ['btw-delete', async () => true],

    // Sidebar sections persisted in the team state.
    ['section-save', async (body) => {
      const section = sections.save(body ?? {})
      if (body?.withRevision === true) return { section: { ...section }, revision: team.revision }
      return section
    }],
    ['section-order', async (body) => {
      sections.order(body?.ids)
      return Array.isArray(team.state.sections) ? team.state.sections : []
    }],
    ['section-delete', async (body) => {
      sections.remove(String(body?.id ?? ''))
      return Array.isArray(team.state.sections) ? team.state.sections : []
    }],

    // Stored artifacts and media blobs from opencode (list plus small preview reads).
    ['artifacts-list', async (body) => {
      const sessionId = typeof body?.sessionId === 'string' && body.sessionId !== '' ? body.sessionId : undefined
      const query = sessionId === undefined ? '' : '?sessionID=' + encodeURIComponent(sessionId)
      const raw = await opencode.request('/experimental/artifacts' + query).catch(() => undefined)
      const list = Array.isArray(raw?.data) ? raw.data : (Array.isArray(raw) ? raw : [])
      return {
        artifacts: (Array.isArray(list) ? list : []).map((entry) => ({
          id: String(entry?.id ?? ''),
          provider: String(entry?.provider ?? ''),
          sessionId: String(entry?.sessionID ?? ''),
          title: String(entry?.title ?? ''),
          entry: String(entry?.entry ?? ''),
          url: String(entry?.url ?? ''),
          visibility: String(entry?.visibility ?? ''),
          createdAt: Number(entry?.time?.created) || 0,
          updatedAt: Number(entry?.time?.updated) || 0,
        })).filter((entry) => entry.id !== ''),
      }
    }],
    ['blobs-list', async (body) => {
      const params = []
      if (typeof body?.sessionId === 'string' && body.sessionId !== '') params.push('sessionID=' + encodeURIComponent(body.sessionId))
      if (typeof body?.mime === 'string' && body.mime !== '') params.push('mime=' + encodeURIComponent(body.mime))
      if (Number.isInteger(body?.limit)) params.push('limit=' + encodeURIComponent(String(Math.min(100, Math.max(1, body.limit)))))
      const query = params.length === 0 ? '' : '?' + params.join('&')
      const raw = await opencode.request('/experimental/blob' + query).catch(() => undefined)
      const list = Array.isArray(raw?.data) ? raw.data : (Array.isArray(raw) ? raw : [])
      return {
        blobs: (Array.isArray(list) ? list : []).map((entry) => ({
          id: String(entry?.id ?? ''),
          type: String(entry?.type ?? 'file'),
          mime: String(entry?.mime ?? ''),
          bytes: Number(entry?.bytes) || 0,
          name: typeof entry?.name === 'string' && entry.name !== '' ? entry.name : '',
          sessionId: typeof entry?.sessionID === 'string' ? entry.sessionID : '',
          createdAt: Number(entry?.time?.created) || 0,
          updatedAt: Number(entry?.time?.updated) || 0,
          ...(entry?.size && typeof entry.size === 'object' && Number(entry.size.width) > 0 && Number(entry.size.height) > 0
            ? { width: Number(entry.size.width), height: Number(entry.size.height) }
            : {}),
          ...(Number.isFinite(Number(entry?.durationMs)) ? { durationMs: Number(entry.durationMs) } : {}),
        })).filter((entry) => entry.id !== ''),
      }
    }],
    ['blob-read', async (body) => {
      const id = String(body?.id ?? '').trim()
      if (id === '') return fail('Missing blob id', 'bot/invalid')
      const content = await opencode.blobContent(id)
      if (content.bytes.length > 4 * 1024 * 1024) return fail('Blob is too large to preview', 'bot/invalid')
      return {
        id,
        mime: content.mime,
        bytes: content.bytes.length,
        dataUrl: 'data:' + content.mime + ';base64,' + content.bytes.toString('base64'),
      }
    }],

    // Background jobs (shell/subagent/image/video/codemode) listed and cancelled from About.
    ['job-list', async (body) => {
      const query = typeof body?.sessionId === 'string' && body.sessionId !== ''
        ? '?sessionID=' + encodeURIComponent(body.sessionId)
        : ''
      const raw = await opencode.jobs(query).catch(() => undefined)
      const list = Array.isArray(raw) ? raw : (raw?.data ?? [])
      const items = (Array.isArray(list) ? list : []).map((job) => ({
        id: String(job?.id ?? ''),
        kind: String(job?.kind ?? ''),
        status: String(job?.status ?? ''),
        title: String(job?.title ?? job?.command ?? job?.description ?? job?.name ?? job?.kind ?? ''),
        sessionId: String(job?.sessionID ?? ''),
        startedAt: Number(job?.time?.started) || 0,
        ...(Number.isFinite(Number(job?.time?.completed)) ? { completedAt: Number(job.time.completed) } : {}),
        ...(typeof job?.progress?.message === 'string' && job.progress.message !== '' ? { message: job.progress.message } : {}),
        ...(typeof job?.command === 'string' && job.command !== '' ? { command: job.command } : {}),
        ...(typeof job?.agent === 'string' && job.agent !== '' ? { agent: job.agent } : {}),
      })).filter((job) => job.id !== '')
      items.sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running') || b.startedAt - a.startedAt)
      return { items: items.slice(0, 50) }
    }],
    ['job-cancel', async (body) => {
      const id = String(body?.id ?? '').trim()
      if (id === '') return fail('Missing job id', 'bot/invalid')
      await opencode.cancelJob(id)
      return true
    }],

    // Saved "always allow" permission rules from opencode, shown on the About page.
    ['permission-list', async () => {
      const raw = await opencode.savedPermissions().catch(() => undefined)
      const list = Array.isArray(raw) ? raw : (raw?.data ?? [])
      const rules = (Array.isArray(list) ? list : [])
        .map((entry) => ({
          id: String(entry?.id ?? ''),
          action: String(entry?.action ?? ''),
          resource: String(entry?.resource ?? ''),
          createdAt: Number(entry?.time?.created) || 0,
        }))
        .filter((entry) => entry.id !== '')
      return { rules }
    }],
    ['permission-delete', async (body) => {
      const id = String(body?.id ?? '').trim()
      if (id === '') return fail('Missing permission rule', 'bot/invalid')
      await opencode.removeSavedPermission(id)
      return true
    }],

    // Context instructions and queued inbox items for a session.
    ['session-instructions', async (body) => {
      const sessionId = String(body?.sessionId ?? '')
      if (sessionId === '') return fail('Missing session', 'bot/invalid')
      const raw = await opencode.request('/experimental/session/' + encodeURIComponent(sessionId) + '/instructions/entries').catch(() => undefined)
      const list = Array.isArray(raw?.data) ? raw.data : (Array.isArray(raw) ? raw : [])
      return { entries: list.filter((entry) => typeof entry?.key === 'string').map((entry) => ({ key: entry.key, value: entry.value })) }
    }],
    ['session-instruction-set', async (body) => {
      const sessionId = String(body?.sessionId ?? '')
      const key = String(body?.key ?? '').trim()
      if (sessionId === '' || !/^[a-z0-9][a-z0-9._-]*$/.test(key)) return fail('Invalid instruction entry', 'bot/invalid')
      await opencode.request('/experimental/session/' + encodeURIComponent(sessionId) + '/instructions/entries/' + encodeURIComponent(key), { method: 'PUT', body: { value: body?.value ?? '' } })
      return true
    }],
    ['session-instruction-delete', async (body) => {
      const sessionId = String(body?.sessionId ?? '')
      const key = String(body?.key ?? '').trim()
      if (sessionId === '' || key === '') return fail('Missing instruction entry', 'bot/invalid')
      await opencode.request('/experimental/session/' + encodeURIComponent(sessionId) + '/instructions/entries/' + encodeURIComponent(key), { method: 'DELETE' })
      return true
    }],
    ['session-inbox', async (body) => {
      const sessionId = String(body?.sessionId ?? '')
      if (sessionId === '') return fail('Missing session', 'bot/invalid')
      const raw = await opencode.sessionInbox(sessionId).catch(() => undefined)
      const items = Array.isArray(raw?.data) ? raw.data : (Array.isArray(raw) ? raw : [])
      return { items }
    }],
    ['session-inbox-update', async (body) => {
      const sessionId = String(body?.sessionId ?? '')
      const itemId = String(body?.itemId ?? '')
      const delivery = body?.delivery === 'queue' ? 'queue' : 'steer'
      if (sessionId === '' || itemId === '') return fail('Missing inbox item', 'bot/invalid')
      await opencode.updateInbox(sessionId, itemId, { delivery })
      return true
    }],
    ['session-inbox-delete', async (body) => {
      const sessionId = String(body?.sessionId ?? '')
      const itemId = String(body?.itemId ?? '')
      if (sessionId === '' || itemId === '') return fail('Missing inbox item', 'bot/invalid')
      await opencode.deleteInbox(sessionId, itemId)
      return true
    }],
    ['session-skill', async (body) => {
      const sessionId = String(body?.sessionId ?? '')
      const id = String(body?.id ?? '').trim()
      if (sessionId === '' || id === '') return fail('Missing skill', 'bot/invalid')
      const answer = await opencode.activateSkill(sessionId, { id, ...(typeof body?.resume === 'boolean' ? { resume: body.resume } : {}) })
      return answer?.data ?? { activated: true }
    }],
    ['workspace-write', async (body) => {
      const result = await workspace.write({
        sessionId: body?.sessionId,
        path: typeof body?.path === 'string' ? body.path : '',
        text: typeof body?.text === 'string' ? body.text : '',
        root: typeof body?.root === 'string' ? body.root : undefined,
      })
      if (result.error !== undefined) return fail(result.error, 'bot/invalid')
      return result
    }],
    ['workspace-find', async (body) => workspace.find({
      sessionId: body?.sessionId,
      query: typeof body?.query === 'string' ? body.query : '',
      type: body?.type,
      limit: Number.isInteger(body?.limit) ? body.limit : 100,
      root: typeof body?.root === 'string' ? body.root : undefined,
    })],

    // Turn change review backed by opencode's session diff (the whole session when no
    // per-turn seq is tracked).
    ['changes-check', async (body) => {
      const sessionId = String(body?.sessionId ?? '')
      if (sessionId === '' || !Number.isInteger(Number(body?.seq))) return false
      return (await sessionChangeList(opencode, sessionId)).length > 0
    }],
    ['workspace-changes', async (body) => {
      const sessionId = String(body?.sessionId ?? '')
      if (sessionId === '') return fail('Missing session', 'bot/invalid')
      const list = await sessionChangeList(opencode, sessionId)
      const seq = Number.isInteger(body?.seq) ? body.seq : 1
      if (Number.isInteger(body?.index)) {
        const entry = list[body.index]
        if (entry === undefined) throw Object.assign(new Error('This file diff is no longer available'), { code: 'bot/stale' })
        const path = String(entry.file ?? entry.path ?? '')
        const patch = typeof entry.patch === 'string' ? entry.patch : ''
        return {
          kind: 'text',
          path,
          hunks: patchHunks(patch),
          ...(entry.status === 'added' ? { before: false } : {}),
          ...(entry.status === 'deleted' ? { after: false } : {}),
        }
      }
      const files = list.map((entry, index) => ({
        index,
        path: String(entry.file ?? entry.path ?? ''),
        display: String(entry.file ?? entry.path ?? ''),
        added: Number(entry.additions ?? entry.added ?? 0) || 0,
        deleted: Number(entry.deletions ?? entry.deleted ?? 0) || 0,
        ...(entry.binary === true ? { binary: true } : {}),
        ...(entry.oversized === true ? { oversized: true } : {}),
      }))
      return {
        sessionId,
        seq,
        turn: seq,
        total: files.length,
        added: files.reduce((sum, file) => sum + file.added, 0),
        deleted: files.reduce((sum, file) => sum + file.deleted, 0),
        files,
      }
    }],

    // The avatar library and direct avatar image lookups.
    ['avatar-library', async (body) => avatars.libraryView(body ?? {})],
    ['avatar-import', async (body) => avatars.importPhotos(Array.isArray(body?.items) ? body.items : [])],
    ['avatar-delete', async (body) => avatars.deletePhoto(String(body?.id ?? ''))],
    ['avatar', async (body) => avatars.imageFor(body ?? {})],

    ['schedules', async () => schedules.view()],
    ['schedule-create', async (body) => schedules.create(body ?? {})],
    ['schedule-delete', async (body) => schedules.remove(body ?? {})],
    ['schedule-pause', async (body) => schedules.pause(body ?? {})],
    ['schedule-enable', async () => schedules.view()],
    ['schedule-run', async (body) => schedules.run(body ?? {})],
    ['session-controls', async (body) => {
      await team.ensure()
      const sessionId = typeof body?.sessionId === 'string' && body.sessionId !== '' ? body.sessionId : team.main()?.sessionId
      if (!sessionId || rooms.roomOf(sessionId) !== undefined) return {}
      const bot = resolveBot(body?.botId ?? body?.sessionId)
      const target = bot?.sessionId === sessionId ? bot.sessionId : sessionId
      const usage = await opencode.request('/experimental/session/' + encodeURIComponent(target) + '/context/usage').then((raw) => raw?.data ?? raw).catch(() => undefined)
      if (usage === undefined || usage === null) return {}
      const used = Number(usage?.window?.measured ?? usage?.estimatedTotal ?? 0)
      const limit = Number(usage?.window?.limit ?? 0)
      if (!(limit > 0)) return {}
      const systemTokens = (Array.isArray(usage?.prompt?.system) ? usage.prompt.system : []).reduce((sum, part) => sum + (Number(part?.tokens) || 0), 0)
      const toolsTokens = (Array.isArray(usage?.prompt?.tools) ? usage.prompt.tools : []).reduce((sum, part) => sum + (Number(part?.tokens) || 0), 0)
      const messageTokens = Math.max(0, used - systemTokens - toolsTokens)
      return {
        model: bot?.model === undefined ? undefined : { ref: bot.model, effort: bot.effort ?? null },
        contextPressure: { pressureTokens: used, projectedTokens: used, contextWindow: limit },
        contextBreakdown: { systemTokens, toolsTokens, messageTokens },
      }
    }],
    ['session-skills', async () => {
      const raw = await opencode.request('/skill').catch(() => undefined)
      const list = Array.isArray(raw) ? raw : (raw?.data ?? [])
      return {
        skills: list.map((entry) => ({
          id: String(entry.id ?? entry.name ?? ''),
          name: String(entry.name ?? entry.id ?? ''),
          description: String(entry.description ?? ''),
          ...(typeof entry.whenToUse === 'string' ? { whenToUse: entry.whenToUse } : {}),
        })).filter((entry) => entry.name !== ''),
      }
    }],

    // DS Bot's Agent presets map to opencode's agents: choosing one switches the session agent.
    ['presets', async () => {
      const raw = await opencode.agents().catch(() => undefined)
      const list = Array.isArray(raw) ? raw : (raw?.data ?? [])
      const presets = list.map((entry) => ({
        id: String(entry.id ?? ''),
        name: String(entry.name ?? entry.id ?? ''),
        description: String(entry.description ?? ''),
        ...(entry.mode ? { mode: entry.mode } : {}),
      })).filter((entry) => entry.id !== '')
      return {
        presets,
        dsBotDefault: { id: 'standard', name: 'Standard', effective: { id: 'standard', name: 'Standard', usable: true } },
      }
    }],

    ['session-fork', async (body) => {
      await team.ensure()
      const bot = resolveBot(String(body.sessionId ?? body.botId ?? ''))
      if (!bot) return fail('Unknown session', 'bot/not-found')
      const sessionId = typeof body.sessionId === 'string' && body.sessionId !== ''
        ? (team.bot(body.sessionId)?.sessionId ?? body.sessionId)
        : bot.sessionId
      const before = typeof body.before === 'string' ? body.before : (typeof body.messageId === 'string' && body.messageId !== '' ? body.messageId : undefined)
      let forked
      try {
        forked = await opencode.forkSession(sessionId, before === undefined ? {} : { before })
      } catch (error) {
        return fail(error?.message ?? 'opencode could not fork the session', 'bot/unavailable')
      }
      if (!forked?.id) return fail('opencode returned no forked session', 'bot/unavailable')
      const branch = team.addBot({
        name: typeof body.name === 'string' && body.name !== '' ? body.name : bot.name + ' (branch)',
        role: bot.role,
        color: bot.color,
        sessionId: forked.id,
        workspace: bot.workspace || team.workspace(),
        model: bot.model,
        effort: bot.effort,
        source: bot.id,
      })
      ctx.feed.emit('live', { key: 'bots-' + Date.now() })
      return { sessionId: forked.id, botId: branch.id }
    }],

    // Check a provider from the Models page. A custom endpoint is probed over HTTP;
    // a configured provider answers from opencode's own model catalog.
    ['provider-test', async (body) => {
      const started = Date.now()
      const model = typeof body.model === 'string' && body.model !== '' ? body.model : undefined
      const baseURL = typeof body.baseURL === 'string' ? body.baseURL.trim() : ''
      if (baseURL !== '') {
        const url = baseURL.replace(/\/+$/, '') + '/models'
        try {
          const headers = { accept: 'application/json' }
          if (typeof body.key === 'string' && body.key.trim() !== '') headers.authorization = 'Bearer ' + body.key.trim()
          const response = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) })
          const latencyMs = Date.now() - started
          if (!response.ok) {
            return ok({ ok: false, mode: model ? 'model' : 'models', ...(model ? { model } : {}), status: response.status, statusCode: response.status, latencyMs, error: 'HTTP ' + response.status })
          }
          const json = await response.json().catch(() => ({}))
          const count = Array.isArray(json?.data) ? json.data.length : (Array.isArray(json?.models) ? json.models.length : undefined)
          return ok({ ok: true, mode: model ? 'model' : 'models', ...(model ? { model } : {}), ...(count === undefined ? {} : { count }), latencyMs })
        } catch (error) {
          return ok({ ok: false, mode: model ? 'model' : 'models', ...(model ? { model } : {}), latencyMs: Date.now() - started, error: error?.message ?? 'Connection failed' })
        }
      }
      const view = await providersView().catch(() => ({ providers: [] }))
      const provider = view.providers.find((entry) => entry.id === String(body.provider ?? ''))
      const latencyMs = Date.now() - started
      if (provider === undefined) return ok({ ok: false, mode: model ? 'model' : 'models', ...(model ? { model } : {}), latencyMs, error: 'Unknown provider' })
      if (model !== undefined && !provider.models.some((entry) => entry.id === model || entry.ref === model)) {
        return ok({ ok: false, mode: 'model', model, latencyMs, error: 'Unknown model' })
      }
      return ok({ ok: true, mode: model ? 'model' : 'models', ...(model ? { model } : {}), count: provider.models.length, latencyMs })
    }],

    ['dismiss-view', async (body) => {
      const entry = forms.bySession(String(body.sessionId ?? ''))
      if (entry === undefined) return true
      await opencode.cancelForm(entry.sessionId, entry.id).catch(() => {})
      forms.drop(entry.id)
      team.save()
      ctx.feed.emit('live', { key: 'forms-' + Date.now() })
      return true
    }],

    // Session export / import: opencode's own transfer format, wrapped into a new Bot so
    // the imported conversation is reachable in the sidebar.
    ['session-export', async (body) => {
      await team.ensure()
      const bot = resolveBot(String(body.sessionId ?? body.botId ?? ''))
      const sessionId = typeof body.sessionId === 'string' && body.sessionId !== ''
        ? (team.bot(body.sessionId)?.sessionId ?? body.sessionId)
        : bot?.sessionId
      if (!sessionId) return fail('No session to export', 'bot/not-found')
      const data = await opencode.exportSession(sessionId)
      return { sessionId, data }
    }],

    ['session-import', async (body) => {
      await team.ensure()
      const payload = body.data ?? body
      if (!payload || typeof payload !== 'object' || !payload.info || !Array.isArray(payload.messages)) {
        return fail('This file is not an OC Bot session export', 'bot/invalid')
      }
      const directory = typeof body.directory === 'string' && body.directory !== '' ? body.directory : team.workspace()
      const info = payload.info
      const remapped = remapTransfer(payload, directory)
      let imported
      try {
        imported = await opencode.importSession({
          info: remapped.info,
          messages: remapped.messages,
          location: { directory },
        })
      } catch (error) {
        // An older opencode without remappable ids still gets one clear answer.
        return fail(error?.detail || error?.message || 'opencode could not import this session', 'bot/invalid')
      }
      const sessionId = imported?.id ?? imported?.sessionID
      if (!sessionId) return fail('opencode returned no imported session', 'bot/unavailable')
      const entry = team.addBot({
        name: typeof body.name === 'string' && body.name !== '' ? body.name : (info?.title || 'Imported Bot'),
        role: 'Member',
        sessionId,
        workspace: directory,
        source: 'import',
      })
      ctx.feed.emit('live', { key: 'bots-' + Date.now() })
      return { sessionId, botId: entry.id, bot: botView(entry, entry.model) }
    }],

    // Working tree state for the Changes drawer header: branch plus status rows.
    ['vcs-info', async (body) => {
      const bot = resolveBot(String(body.sessionId ?? body.botId ?? ''))
      const directory = body.directory || bot?.workspace || team.workspace()
      const query = '?location[directory]=' + encodeURIComponent(directory)
      let branch
      let provider
      let defaultBranch
      const raw = await opencode.request('/vcs' + query).catch(() => undefined)
      const info = raw?.data ?? raw
      if (info && typeof info === 'object' && info.branch && typeof info.branch === 'object') {
        branch = info.branch.current ?? undefined
        defaultBranch = info.branch.default ?? undefined
        provider = info.provider
      }
      if (!branch) {
        const branches = await opencode.request('/vcs/branch' + query).catch(() => undefined)
        const list = branches?.data ?? branches
        if (Array.isArray(list) && list.length === 1) branch = list[0]
      }
      if (!branch) {
        branch = await new Promise((resolve) => {
          exec('git -C "' + String(directory).replaceAll('"', '') + '" rev-parse --abbrev-ref HEAD', { windowsHide: true, timeout: 3000 }, (error, stdout) => {
            const name = String(stdout ?? '').trim()
            resolve(error ? undefined : (name === '' || name === 'HEAD' ? undefined : name))
          })
        })
      }
      const statusRaw = await opencode.request('/vcs/status' + query).catch(() => undefined)
      const status = statusRaw?.data ?? statusRaw
      return {
        directory,
        branch: branch ?? null,
        ...(defaultBranch === undefined ? {} : { defaultBranch }),
        ...(provider === undefined ? {} : { provider }),
        status: Array.isArray(status) ? status : [],
      }
    }],

    // Review base, working diff and repository init around the same directory vcs-info uses.
    ['vcs-base', async (body) => {
      const bot = resolveBot(String(body.sessionId ?? body.botId ?? ''))
      const directory = body.directory || bot?.workspace || team.workspace()
      const query = '?location[directory]=' + encodeURIComponent(directory)
      const raw = await opencode.request('/vcs/base' + query).catch(() => undefined)
      const base = raw !== null && typeof raw === 'object' && Object.prototype.hasOwnProperty.call(raw, 'data') ? raw.data : raw
      return { directory, base: base && typeof base === 'object' ? base : null }
    }],
    ['vcs-diff', async (body) => {
      const bot = resolveBot(String(body.sessionId ?? body.botId ?? ''))
      const directory = body.directory || bot?.workspace || team.workspace()
      const mode = ['working', 'branch', 'committed'].includes(body.mode) ? body.mode : 'working'
      const query = '?location[directory]=' + encodeURIComponent(directory) + '&mode=' + encodeURIComponent(mode)
      const raw = await opencode.request('/vcs/diff' + query).catch(() => undefined)
      const list = Array.isArray(raw) ? raw : (raw?.data ?? [])
      return {
        directory,
        mode,
        files: (Array.isArray(list) ? list : []).map((entry) => ({
          file: String(entry?.file ?? entry?.path ?? ''),
          additions: Number(entry?.additions ?? entry?.added ?? 0) || 0,
          deletions: Number(entry?.deletions ?? entry?.deleted ?? 0) || 0,
          status: String(entry?.status ?? 'modified'),
        })).filter((entry) => entry.file !== ''),
      }
    }],
    ['vcs-init', async (body) => {
      const bot = resolveBot(String(body.sessionId ?? body.botId ?? ''))
      const directory = body.directory || bot?.workspace || team.workspace()
      const query = '?location[directory]=' + encodeURIComponent(directory)
      await opencode.request('/vcs/init' + query, { method: 'POST' })
      return { directory, initialized: true }
    }],

    // Worktrees for a project directory: list, create and remove through opencode.
    ['worktree-list', async (body) => {
      const bot = resolveBot(String(body.sessionId ?? body.botId ?? ''))
      const directory = body.directory || bot?.workspace || team.workspace()
      const projects = await opencode.request('/project').catch(() => [])
      const list = Array.isArray(projects) ? projects : (projects?.data ?? [])
      const project = list.find((entry) => entry?.canonical && String(entry.canonical).toLowerCase() === String(directory).toLowerCase()) ?? list[0]
      if (!project?.id) return { directory, projectID: null, worktrees: [] }
      const query = '?projectID=' + encodeURIComponent(project.id)
      const raw = await opencode.request('/worktree' + query).catch(() => [])
      const rows = Array.isArray(raw) ? raw : (raw?.data ?? [])
      return { directory, projectID: project.id, worktrees: rows.map((entry) => (typeof entry === 'string' ? { directory: entry } : entry)) }
    }],

    ['worktree-create', async (body) => {
      const bot = resolveBot(String(body.sessionId ?? body.botId ?? ''))
      const directory = body.directory || bot?.workspace || team.workspace()
      const projects = await opencode.request('/project').catch(() => [])
      const list = Array.isArray(projects) ? projects : (projects?.data ?? [])
      const project = list.find((entry) => entry?.canonical && String(entry.canonical).toLowerCase() === String(directory).toLowerCase()) ?? list[0]
      if (!project?.id) return fail('This folder is not an opencode project', 'bot/invalid')
      const name = String(body.name ?? '').trim()
      if (name === '') return fail('Give the worktree a name', 'bot/invalid')
      const payload = { projectID: project.id, name }
      if (typeof body.branch === 'string' && body.branch.trim() !== '') payload.branch = body.branch.trim()
      if (typeof body.target === 'string' && body.target.trim() !== '') payload.directory = body.target.trim()
      const created = await opencode.createWorktree(payload)
      return { directory: created?.directory ?? created?.data?.directory ?? null }
    }],

    ['worktree-switch', async (body) => {
      const bot = resolveBot(String(body.sessionId ?? body.botId ?? ''))
      if (!bot) return fail('Unknown Bot', 'bot/not-found')
      const directory = String(body.directory ?? '').trim()
      if (directory === '') return fail('Missing worktree', 'bot/invalid')
      try {
        const info = await import('node:fs/promises').then((fs) => fs.stat(directory))
        if (!info.isDirectory()) return fail('Not a folder', 'bot/invalid')
      } catch {
        return fail('This worktree does not exist', 'bot/invalid')
      }
      await opencode.moveSession(bot.sessionId, directory)
      bot.workspace = directory
      delete bot.workDir
      team.save()
      ctx.feed.emit('live', { key: 'workspace-' + Date.now() })
      return { directory }
    }],

    ['worktree-remove', async (body) => {
      const directory = String(body.directory ?? '').trim()
      const projectID = String(body.projectID ?? '').trim()
      if (directory === '' || projectID === '') return fail('Missing worktree', 'bot/invalid')
      await opencode.removeWorktree({ projectID, directory, force: body.force === true })
      return true
    }],

    // Scheduled tasks are opencode automations. The window uses its own small panel; the
    // payload adapts prompt-based automations to a few simple trigger forms.
    ['automation-list', async (body) => {
      const query = typeof body.sessionId === 'string' && body.sessionId !== '' && body.sessionId !== 'all'
        ? '?sessionID=' + encodeURIComponent(body.sessionId)
        : ''
      const rows = await opencode.automations(query).catch(() => [])
      return { automations: Array.isArray(rows) ? rows : [] }
    }],

    ['automation-create', async (body) => {
      await team.ensure()
      const bot = resolveBot(String(body.botId ?? ''))
      const sessionId = typeof body.sessionId === 'string' && body.sessionId !== ''
        ? (team.bot(body.sessionId)?.sessionId ?? body.sessionId)
        : bot?.sessionId
      if (!sessionId) return fail('No session for the task', 'bot/not-found')
      const name = String(body.name ?? '').trim()
      const prompt = String(body.prompt ?? '').trim()
      if (name === '') return fail('Give the task a name', 'bot/invalid')
      if (prompt === '') return fail('Write what the task should ask', 'bot/invalid')
      let trigger = body.trigger
      if (!trigger || typeof trigger !== 'object') {
        const kind = String(body.kind ?? 'every')
        if (kind === 'cron') trigger = { type: 'cron', cron: String(body.expression ?? '').trim() }
        else if (kind === 'at') trigger = { type: 'at', at: String(body.at ?? '').trim() }
        else trigger = { type: 'every', every: String(body.every ?? '1 hour').trim() }
      }
      const directory = bot?.workspace || team.workspace()
      const created = await opencode.createAutomation({
        sessionID: sessionId,
        directory,
        name,
        trigger,
        action: { type: 'prompt', prompt },
        ...(typeof body.expires === 'string' && body.expires.trim() !== '' ? { expires: body.expires.trim() } : {}),
      })
      return created?.data ?? created
    }],

    ['automation-update', async (body) => {
      const id = String(body.id ?? '').trim()
      if (id === '') return fail('Missing task', 'bot/invalid')
      const answer = await opencode.updateAutomation(id, body.patch ?? {})
      return answer?.data ?? answer
    }],

    ['automation-delete', async (body) => {
      const id = String(body.id ?? '').trim()
      if (id === '') return fail('Missing task', 'bot/invalid')
      await opencode.deleteAutomation(id)
      return true
    }],

    ['automation-action', async (body) => {
      const id = String(body.id ?? '').trim()
      const action = String(body.action ?? '').trim()
      if (id === '' || !['pause', 'resume', 'run'].includes(action)) return fail('Invalid task action', 'bot/invalid')
      const answer = await opencode.automationAction(id, action)
      return answer?.data ?? answer
    }],

    ['folder-list', async (body) => workspace.listAbsolute(
      typeof body.path === 'string' && body.path !== '' ? body.path : homedir(),
      { includeHidden: body.includeHidden === true },
    )],
  ])

  return handlers
}

export async function handleBot({ endpoint, payload }, ctx) {
  if (typeof endpoint !== 'string' || endpoint === '') {
    return fail('Missing endpoint', 'bot/invalid')
  }
  if (payload !== null && typeof payload !== 'object') {
    return fail('Payload must be an object or null', 'bot/invalid')
  }

  const handler = ctx.handlers.get(endpoint)
  if (handler !== undefined) {
    try {
      const value = await handler(payload ?? {}, ctx)
      // Handlers either return a value or a ready-made envelope (fail()).
      if (value !== null && typeof value === 'object' && typeof value.ok === 'boolean') return value
      return { ok: true, value }
    } catch (error) {
      ctx.log('error', 'endpoint failed', { endpoint, message: error?.message, code: error?.code })
      if (error?.code === 'opencode/network') return fail('opencode is unavailable', 'bot/unavailable')
      if (error?.code === 'opencode/http') {
        // A rejected request is the caller's problem (a bad file, a missing model), not an
        // outage; only 5xx means opencode itself is in trouble.
        const status = Number(error?.status ?? 0)
        if (status >= 400 && status < 500) {
          return fail(String(error?.detail ?? '').slice(0, 400) || error.message, 'bot/invalid')
        }
        return fail('opencode is unavailable', 'bot/unavailable')
      }
      if (error?.code === 'bot/not-found') return fail(error.message, 'bot/not-found')
      if (error?.code === 'bot/invalid') return fail(error.message, 'bot/invalid')
      if (error?.code === 'bot/stale') return fail(error.message, 'bot/stale')
      return fail(error?.message ?? 'Request failed', 'bot/internal')
    }
  }

  if (isRemoved(endpoint)) {
    ctx.log('debug', 'unsupported endpoint', { endpoint })
    return UNSUPPORTED(endpoint)
  }

  ctx.log('warn', 'unimplemented endpoint', { endpoint, mvp: MVP_ENDPOINTS.has(endpoint) })
  return NOT_IMPLEMENTED(endpoint)
}