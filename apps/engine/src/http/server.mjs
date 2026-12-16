// The single HTTP surface: UI, api/bot, and the two SSE streams share one origin so
// DS Bot's relative fetches and cookies work unchanged.

import { createServer } from 'node:http'
import { statSync } from 'node:fs'
import { createHandlers, handleBot } from '../routes/bot.mjs'
import { createFeed } from '../routes/feed.mjs'
import { connectSession } from '../routes/session.mjs'
import { serveStatic } from '../routes/static.mjs'
import { createOpencodeClient } from '../opencode/client.mjs'
import { createHub } from '../opencode/hub.mjs'
import { createCatalog } from '../domain/catalog.mjs'
import { createHistory } from '../domain/history.mjs'
import { createStaged } from '../domain/staged.mjs'
import { createWorkspace } from '../domain/workspace.mjs'
import { createRooms } from '../domain/rooms.mjs'
import { createUpdate } from '../domain/update.mjs'
import { createTerminals } from '../domain/terminal.mjs'
import { createUsage } from '../domain/usage.mjs'
import { createAutostart } from '../domain/autostart.mjs'
import { createApprovals } from '../domain/approvals.mjs'
import { createForms } from '../domain/forms.mjs'
import { createTeam } from '../domain/team.mjs'
import { createBackgrounds } from '../domain/backgrounds.mjs'
import { createSchedules } from '../domain/schedules.mjs'
import { createMemory } from '../domain/memory.mjs'
import { createSide } from '../domain/side.mjs'
import { createSections } from '../domain/sections.mjs'
import { createAvatars } from '../domain/avatars.mjs'
import { readRuntimeStatus } from '../domain/runtime.mjs'
import { fail, sendJson, sendText } from './envelope.mjs'

const BODY_LIMIT = 8 * 1024 * 1024
const COOKIE = 'ocbot'

export function startServer(config, { log }) {
  const feed = createFeed()
  const opencode = createOpencodeClient(config.opencode)
  const catalog = createCatalog({ opencode, log })
  // Warm it while the window is still loading: a fresh server answers with an empty
  // provider list for a few seconds, and the first `state` should not wait for it.
  void catalog.list()
  const team = createTeam({ dataDir: config.dataDir, opencode, log })
  const approvals = createApprovals({ team, opencode, log })
  const forms = createForms({ opencode, log })
  // Stable event numbering for the follow stream's sliding window.
  const history = createHistory({ opencode })
  const staged = createStaged({ dataDir: config.dataDir, log })
  const workspace = createWorkspace({ team, log })
  const backgrounds = createBackgrounds({ dataDir: config.dataDir, log })
  const schedules = createSchedules({ team, opencode, log })
  const memory = createMemory({ dataDir: config.dataDir, team, log })
  const side = createSide({ dataDir: config.dataDir, team, opencode, log, feed })
  const sections = createSections({ team })
  const avatars = createAvatars({ dataDir: config.dataDir, team, log })
  const terminals = createTerminals({ log, workspace, feed })
  const usage = createUsage({ dataDir: config.dataDir, opencode, log, team })
  const autostart = createAutostart({ log })
  const rooms = createRooms({ team, opencode, log, dataDir: config.dataDir, feed })
  const update = createUpdate({ dataDir: config.dataDir, log, version: process.env.OCBOT_VERSION })
  const hub = createHub({
    opencode,
    log,
    onEvent: (event) => {
      approvals.handle(event)
      forms.handle(event)
      // A waiting approval is part of `state.work`; a window only re-pulls state on a
      // feed frame, so the change has to be announced.
      if (event?.type === 'permission.asked' || event?.type === 'permission.replied') {
        feed.emit('live', { key: 'approvals-' + Date.now() })
      }
      if (event?.type === 'form.created' || event?.type === 'form.replied' || event?.type === 'form.cancelled') {
        // `questions` is part of the roster, not of `work`; DS Bot only merges it on a
        // full state, which a changed revision triggers. A liveKey change alone is not enough.
        team.save()
        feed.emit('live', { key: 'forms-' + Date.now() })
      }
    },
  })
  // A cold opencode registers providers a moment after it answers /app. The first
  // `state` can therefore arrive before the catalog is ready; once it fills in, tell
  // the windows to pull state again instead of leaving an empty model picker.
  const warmCatalog = async () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const models = await catalog.list().catch(() => [])
      if (models.length > 0) {
        feed.emit('live', { key: 'catalog-' + Date.now() })
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 1500))
    }
    log('warn', 'model catalog stayed empty')
  }

  const handlers = createHandlers({ config, team, opencode, catalog, approvals, forms, history, staged, workspace, backgrounds, schedules, memory, side, sections, avatars, rooms, update, terminals, usage, autostart, log, feed })
  const ctx = { config, log, feed, opencode, hub, catalog, team, approvals, forms, history, staged, workspace, backgrounds, schedules, memory, side, sections, avatars, rooms, update, terminals, usage, autostart, handlers }

  // Liveness for the idle exit: requests keep the engine alive, and open SSE streams
  // (a visible window) keep it alive even when it is otherwise quiet.
  const activity = { last: Date.now(), sse: 0 }
  const authEnabled = config.token !== ''

  void warmCatalog()

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      log('error', 'request failed', { url: req.url, message: error?.message })
      if (!res.headersSent) sendJson(res, fail('Internal error', 'bot/internal'), 500)
      else res.end()
    })
  })

  // The plugin tells the engine which project its window is showing. The Bot's own
  // session moves there, so its tools work in the user's project rather than the
  // engine's install folder.
  async function setWorkspace(directory) {
    const clean = String(directory ?? '').trim()
    if (clean === '') return { ok: false, message: 'Missing directory' }
    try {
      if (!statSync(clean).isDirectory()) return { ok: false, message: 'Not a directory' }
    } catch {
      return { ok: false, message: 'Directory does not exist' }
    }

    await team.ensure(clean)
    const main = team.main()
    if (!main) return { ok: false, message: 'No bot yet' }
    if (main.workspace === clean) return { ok: true, directory: clean }

    try {
      await opencode.moveSession(main.sessionId, clean)
    } catch (error) {
      return { ok: false, message: error?.message ?? 'Session move failed' }
    }
    main.workspace = clean
    team.save()
    feed.emit('live', { key: 'workspace-' + Date.now() })
    return { ok: true, directory: clean }
  }

  async function handle(req, res) {
    activity.last = Date.now()
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`)
    const path = url.pathname

    if (path === '/healthz') {
      const opencode = await probeOpencode(config)
      const runtime = readRuntimeStatus(config.dataDir)
      return sendJson(res, { ok: true, opencode, engine: true, boot: feed.boot, build: process.env.OCBOT_BUILD_ID ?? '', ...(runtime === undefined ? {} : { runtime }) })
    }

    // One-shot token: exchange for a cookie, then drop it from the address bar.
    if (req.method === 'GET' && path === '/' && authEnabled && url.searchParams.has('token')) {
      const given = url.searchParams.get('token')
      if (!timingSafeEqual(given, config.token)) return sendText(res, 'forbidden', 403)
      res.writeHead(302, {
        location: '/',
        'set-cookie': `${COOKIE}=${config.token}; HttpOnly; SameSite=Strict; Path=/`,
        'cache-control': 'no-store',
      })
      return res.end()
    }

    const authed = !authEnabled || hasValidCredential(req, config.token)

    if (path === '/api/bot') {
      if (req.method !== 'POST') return sendText(res, 'method not allowed', 405)
      if (!authed) return sendJson(res, fail('Unauthorized', 'bot/refused'), 401)
      if (!originAllowed(req, config)) return sendJson(res, fail('Bad origin', 'bot/refused'), 403)
      const body = await readJson(req)
      if (body === undefined) return sendJson(res, fail('Invalid JSON body', 'bot/invalid'))
      const result = await handleBot(body, ctx)
      return sendJson(res, result)
    }

    if (path === '/api/bot/feed') {
      if (!authed) return sendText(res, 'unauthorized', 401)
      const after = Number.parseInt(url.searchParams.get('after') ?? '', 10)
      const lastId = req.headers['last-event-id']
      const parsed = parseLastEventId(lastId)
      activity.sse += 1
      req.on('close', () => { activity.sse = Math.max(0, activity.sse - 1) })
      feed.connect(req, res, {
        after: Number.isFinite(after) ? after : parsed?.seq,
        boot: url.searchParams.get('boot') ?? parsed?.boot,
      })
      return
    }

    if (path === '/api/bot/session') {
      if (!authed) return sendText(res, 'unauthorized', 401)
      const id = url.searchParams.get('id')
      if (!id) return sendJson(res, fail('Missing session id', 'bot/invalid'), 400)
      activity.sse += 1
      req.on('close', () => { activity.sse = Math.max(0, activity.sse - 1) })
      connectSession(req, res, { id, after: Number.parseInt(url.searchParams.get('after') ?? '0', 10) || 0, ctx })
      return
    }

    if (path.startsWith('/internal/')) {
      if (!authed) return sendJson(res, fail('Unauthorized', 'bot/refused'), 401)

      if (path === '/internal/workspace' && req.method === 'POST') {
        const body = await readJson(req)
        if (body === undefined) return sendJson(res, fail('Invalid JSON body', 'bot/invalid'))
        const result = await setWorkspace(body.directory)
        if (!result.ok) return sendJson(res, fail(result.message, 'bot/invalid'))
        return sendJson(res, { ok: true, value: { directory: result.directory } })
      }

      // TODO(P1): notify / badge / drag / open-in-app, forwarded to the shell channel.
      return sendJson(res, fail('Not implemented', 'bot/not-implemented'))
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 'not found', 404)
    return serveStatic(req, res, { uiDir: config.uiDir, pathname: path })
  }

  // Start the shared event subscription once the server owns the client.
  hub.start()

  return {
    server,
    feed,
    usage,
    activity,
    listen: () => new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(config.port, config.host, () => {
        server.off('error', reject)
        resolve(server.address())
      })
    }),
    close: () => new Promise((resolve) => {
      hub.stop()
      server.close(() => resolve())
    }),
  }
}

function parseLastEventId(raw) {
  if (typeof raw !== 'string') return undefined
  const colon = raw.lastIndexOf(':')
  if (colon <= 0) return undefined
  const seq = Number.parseInt(raw.slice(colon + 1), 10)
  if (!Number.isFinite(seq)) return undefined
  return { boot: raw.slice(0, colon), seq }
}

function hasValidCredential(req, token) {
  const header = req.headers.authorization
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    if (timingSafeEqual(header.slice(7), token)) return true
  }
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const [name, ...rest] = part.trim().split('=')
    if (name === COOKIE && timingSafeEqual(rest.join('='), token)) return true
  }
  return false
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

// Loopback-only means a hostile page must not be able to POST here with the user's cookie.
function originAllowed(req, config) {
  const origin = req.headers.origin
  if (typeof origin !== 'string' || origin === '') return true
  try {
    const parsed = new URL(origin)
    const port = config.port === 0 ? req.socket.localPort : config.port
    return parsed.hostname === '127.0.0.1' && parsed.port === String(port)
  } catch {
    return false
  }
}

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > BODY_LIMIT) return undefined
    chunks.push(chunk)
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return parsed !== null && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

async function probeOpencode(config) {
  try {
    const response = await fetch(`${config.opencode.url.replace(/\/+$/, '')}/app`, {
      headers: config.opencode.auth ? { authorization: config.opencode.auth } : {},
      signal: AbortSignal.timeout(750),
    })
    return response.ok
  } catch {
    return false
  }
}