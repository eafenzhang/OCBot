// The dispatcher mirrors DS Bot's channel.js switch, but only for endpoints OC Bot
// serves. Unknown endpoints are refused instead of failing the request, so a newer UI
// can still boot against an older engine.

import { dirname, join } from 'node:path'
import { exec } from 'node:child_process'
import { homedir } from 'node:os'
import { NOT_IMPLEMENTED, UNSUPPORTED, fail } from '../http/envelope.mjs'
import { botView, buildState, effortList, modelRefOf } from '../domain/state.mjs'

// DS Bot's own services: secrets, connectors, mail, phone pairing, IM bridges, its open
// API, capability approvals, telemetry, its updater, and local-agent hosting (opencode is
// that role here). The UI surfaces for these are removed at build time; this list keeps
// stray calls answering honestly instead of "not implemented yet".
const REMOVED_PREFIXES = [
  'secret-', 'connector-', 'mail-', 'phone-', 'im-', 'api-', 'capability-',
  'telemetry-', 'diagnostics-', 'local-agent-', 'avatar-',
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
  'workspace-list', 'workspace-read', 'workspace-watch', 'workspace-unwatch', 'workspace-open', 'terminal-run', 'usage-summary', 'usage-limits', 'skill-list', 'mcp-list', 'session-diff', 'session-revert', 'session-compact', 'command-list', 'command-run', 'agent-list', 'agent-set',
  'terminal-open', 'terminal-list', 'terminal-read', 'terminal-input', 'terminal-resize', 'terminal-close', 'terminal-shells', 'usage-hourly', 'usage-sample',
  'create-room', 'update-room', 'delete-room', 'room-chat', 'group-rows', 'group-search', 'room-progress', 'room-todo',
  'stop-room-work', 'stop-member-work',
])

export function createHandlers(ctx) {
  const { team, opencode, catalog, approvals, forms, staged, workspace, rooms, update, terminals, usage, autostart } = ctx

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
  const configDocs = async () => {
    const raw = await opencode.request('/config').catch(() => [])
    return Array.isArray(raw) ? raw : (raw?.data ?? [])
  }

  const chatModelsOf = (id, provider) => Object.entries(provider?.models ?? {})
    .filter(([, model]) => model?.disabled !== true)
    .filter(([, model]) => model?.type === undefined || model.type === 'text' || model.type === 'chat')
    .map(([modelId, model]) => ({ id: modelId, ref: id + '/' + modelId, name: model?.name ?? modelId }))

  async function providersView() {
    const documents = await configDocs()
    const byProvider = new Map()
    for (const document of documents) {
      for (const [id, provider] of Object.entries(document?.info?.providers ?? {})) {
        const models = chatModelsOf(id, provider)
        if (models.length === 0) continue
        const known = byProvider.get(id)
        if (known !== undefined) {
          const seen = new Set(known.models.map((model) => model.id))
          known.models.push(...models.filter((model) => !seen.has(model.id)))
          continue
        }
        // opencode only lists a provider it can serve, so the presence of models is the
        // proof that it is authorised (a stored key, an account, or the environment).
        // The key form still lets a different key be entered for providers that take one.
        byProvider.set(id, {
          id,
          name: provider?.name ?? id,
          models,
          key: { configured: true },
        })
      }
    }
    const providers = [...byProvider.values()].sort((a, b) => a.name.localeCompare(b.name))
    // Adding or editing an endpoint is not wired to opencode's config yet; the page lists
    // what exists and lets a key be entered.
    return { available: true, providers, addable: [], protocols: [] }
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

  const handlers = new Map([
    ['state', async () => {
      await team.ensure()
      const main = team.main()
      if (main) {
        await approvals.sync(main.sessionId)
        await forms.sync(main.sessionId)
      }
      const models = await catalog.list()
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

      return buildState(team, { model, models, approvals: approvals.view(), questions: forms.view() })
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

      const prompt = { text }
      if (attached.length > 0) prompt.files = attached.map((entry) => staged.promptFile(entry))
      if (typeof body.requestId === 'string' && body.requestId !== '') prompt.id = body.requestId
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
      return { modelsKey: modelRefOf(await mainModel()) ?? 'none' }
    }],
    // The reasoning levels opencode advertises for a model (its `variants`), which is
    // what the composer's effort picker shows.
    ['efforts', async (body) => {
      const ref = typeof body.ref === 'string' ? body.ref : ''
      const entry = (await catalog.list()).find((model) => model.ref === ref)
      return { efforts: effortList(entry?.efforts) }
    }],
    ['notices', async () => ({ notices: [] })],

    ['create-room', async (body) => rooms.create({
      members: Array.isArray(body.members) ? body.members : [],
      name: typeof body.name === 'string' ? body.name : '',
      mode: body.mode,
      admin: body.admin,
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

    ['mcp-list', async () => {
      const raw = await opencode.request('/mcp').catch(() => undefined)
      const list = Array.isArray(raw) ? raw : (raw?.data ?? [])
      return { servers: list.map((entry) => ({ id: String(entry.id ?? entry.name ?? ''), status: String(entry.status ?? entry.state ?? '') })) }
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
        })
      } catch (error) {
        if (error?.code === 'terminal/unsupported') return fail(error.message, 'bot/unsupported')
        throw error
      }
      return session ?? fail('The terminal could not be started', 'bot/unavailable')
    }],
    ['terminal-list', async () => ({ terminals: terminals.list() })],
    ['terminal-read', async (body) => terminals.read(body.id, { after: Number.isInteger(body.after) ? body.after : 0 })],
    ['terminal-input', async (body) => ({ written: terminals.input(body.id, body.data) })],
    ['terminal-resize', async (body) => ({ resized: terminals.resize(body.id, body.cols, body.rows) })],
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
    })],

    ['workspace-read', async (body) => workspace.read({
      sessionId: body.sessionId,
      path: typeof body.path === 'string' ? body.path : '',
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
      const id = String(body.provider ?? '')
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
      return {
        id: provider.id,
        displayName: { value: provider.name },
        baseURL: { value: '' },
        api: { value: '', choices: [] },
        models: { user: provider.models.map((model) => model.id) },
        key: provider.key,
        // Only the key is editable on this host; endpoint and model edits would have to
        // be written back into opencode's config, which is not designed yet.
        fields: ['key'],
      }
    }],

    ['provider-key', async (body) => {
      const provider = String(body.provider ?? '')
      if (body.value === null) await removeProviderKey(provider)
      else await saveProviderKey(provider, String(body.value ?? '').trim())
      return providersView()
    }],

    ['provider-save', async (body) => {
      const provider = String(body.provider ?? body.id ?? '')
      const patch = body.patch ?? {}
      if (patch !== null && typeof patch === 'object' && Object.keys(patch).length > 0) {
        return fail('OC Bot cannot edit a provider endpoint yet', 'bot/unsupported')
      }
      const key = typeof body.key === 'string' ? body.key.trim() : ''
      if (key !== '' && !(await saveProviderKey(provider, key))) {
        return fail('This key could not be saved', 'bot/invalid')
      }
      return providersView()
    }],

    ['provider-remove', async (body) => {
      await removeProviderKey(String(body.provider ?? ''))
      return providersView()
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

    ['folder-list', async (body) => {
      const root = typeof body.path === 'string' && body.path !== '' ? body.path : homedir()
      const { readdir, stat } = await import('node:fs/promises')
      const entries = await readdir(root, { withFileTypes: true })
      const folders = entries
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
        .slice(0, 200)
        .map((entry) => ({ name: entry.name, path: join(root, entry.name) }))
      return { path: root, parent: dirname(root), folders }
    }],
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