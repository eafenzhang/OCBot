// The dispatcher mirrors DS Bot's channel.js switch, but only for endpoints OC Bot
// serves. Unknown endpoints are refused instead of failing the request, so a newer UI
// can still boot against an older engine.

import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { NOT_IMPLEMENTED, UNSUPPORTED, fail } from '../http/envelope.mjs'
import { botView, buildState, modelRefOf } from '../domain/state.mjs'

// DS Bot's own services: secrets, connectors, mail, phone pairing, IM bridges, its open
// API, capability approvals, telemetry, its updater, and local-agent hosting (opencode is
// that role here). The UI surfaces for these are removed at build time; this list keeps
// stray calls answering honestly instead of "not implemented yet".
const REMOVED_PREFIXES = [
  'secret-', 'connector-', 'mail-', 'phone-', 'im-', 'api-', 'capability-',
  'telemetry-', 'diagnostics-', 'local-agent-', 'avatar-', 'update-',
]
const REMOVED_ENDPOINTS = new Set([
  'bot-capability', 'dsh-update-install', 'release-notes-claim', 'repo-stars',
])

const isRemoved = (endpoint) =>
  REMOVED_ENDPOINTS.has(endpoint) || REMOVED_PREFIXES.some((prefix) => endpoint.startsWith(prefix))

export const MVP_ENDPOINTS = new Set([
  'state', 'chat', 'earlier', 'send', 'stop-chat', 'models', 'efforts',
  'approval-answer', 'answer-question', 'dismiss-question', 'new-part',
  'create-bot', 'update-bot', 'delete-bot', 'create-room', 'room-chat',
  'stage-image', 'stage-file', 'file-text', 'folder-list', 'notices',
])

export function createHandlers(ctx) {
  const { team, opencode, catalog, approvals, forms, staged } = ctx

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
      const sessionId = typeof body.sessionId === 'string' && body.sessionId !== ''
        ? body.sessionId
        : bot?.sessionId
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
    ['efforts', async () => ({ efforts: [] })],
    ['notices', async () => ({ notices: [] })],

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
      const existing = team.bot(String(body.botId ?? ''))
      if (!existing) return fail('Unknown Bot', 'bot/not-found')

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
      const ok = await team.deleteBot(String(body.botId ?? ''))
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