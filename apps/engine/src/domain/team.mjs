// The team is the only thing OC Bot owns: a Bot identity bound to an opencode Session.
// Session content never lands here; it stays in opencode, which is the single source of
// truth for messages and parts.

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const FILE = 'team.json'
const COLORS = ['#4f7cff', '#e0603f', '#2fa36b', '#9a5bd6', '#d09a2d']

const empty = () => ({
  revision: 0,
  mainBotId: null,
  bots: [],
  rooms: [],
  prefs: {},
})

export function createTeam({ dataDir, opencode, log }) {
  mkdirSync(dataDir, { recursive: true })
  const path = join(dataDir, FILE)
  let state = read()

  function read() {
    try {
      if (!existsSync(path)) return empty()
      const parsed = JSON.parse(readFileSync(path, 'utf8'))
      return { ...empty(), ...parsed }
    } catch (error) {
      log('warn', 'team.json unreadable, starting empty', { message: error?.message })
      return empty()
    }
  }

  function save() {
    state.revision += 1
    const tmp = `${path}.tmp`
    // rename is atomic on the same volume: a crash leaves the previous file intact.
    writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
    renameSync(tmp, path)
    return state.revision
  }

  const bot = (id) => state.bots.find((entry) => entry.id === id)
  const main = () => bot(state.mainBotId) ?? state.bots[0]

  // Two requests at boot (state and chat) would otherwise create two sessions.
  let ensuring = null

  function ensure(workspace) {
    ensuring ??= doEnsure(workspace).finally(() => { ensuring = null })
    return ensuring
  }

  async function doEnsure(workspace) {
    if (state.bots.length > 0) {
      // A saved session may have been deleted outside OC Bot; rebind instead of failing.
      const current = state.bots[0]
      try {
        await opencode.getSession(current.sessionId)
        return state
      } catch {
        log('warn', 'saved session is gone, creating a new one', { sessionId: current.sessionId })
        state.bots = []
        state.mainBotId = null
      }
    }

    const directory = workspace || process.env.OCBOT_WORKSPACE || process.cwd()
    const session = await opencode.createSession({ location: { directory } })
    if (!session?.id) throw new Error('opencode returned no session id')
    const id = `bot_${randomBytes(4).toString('hex')}`
    state.bots = [{
      id,
      name: 'Main Bot',
      role: 'Main',
      color: COLORS[0],
      sessionId: session.id,
      workspace: directory,
      createdAt: Date.now(),
    }]
    state.mainBotId = id
    save()
    log('info', 'created main bot', { botId: id, sessionId: session.id })
    return state
  }

  async function createBot({ name, role, color } = {}) {
    const directory = state.bots[0]?.workspace || process.env.OCBOT_WORKSPACE || process.cwd()
    const session = await opencode.createSession({ location: { directory } })
    const id = `bot_${randomBytes(4).toString('hex')}`
    const entry = {
      id,
      name: String(name || 'Bot'),
      role: String(role || 'Member'),
      color: String(color || COLORS[state.bots.length % COLORS.length]),
      sessionId: session.id,
      workspace: directory,
      createdAt: Date.now(),
    }
    state.bots.push(entry)
    if (state.mainBotId === null) state.mainBotId = id
    save()
    return entry
  }

  async function updateBot(botId, patch = {}) {
    const entry = bot(botId)
    if (!entry) return undefined
    for (const key of ['name', 'role', 'color']) {
      if (typeof patch[key] === 'string') entry[key] = patch[key]
    }
    if (patch.effort === null) delete entry.effort
    else if (typeof patch.effort === 'string') entry.effort = patch.effort
    save()
    return entry
  }

  async function deleteBot(botId) {
    const entry = bot(botId)
    if (!entry) return false
    await opencode.deleteSession(entry.sessionId).catch(() => {})
    state.bots = state.bots.filter((item) => item.id !== botId)
    if (state.mainBotId === botId) state.mainBotId = state.bots[0]?.id ?? null
    save()
    return true
  }

  return {
    get state() { return state },
    get revision() { return state.revision },
    ensure,
    bot,
    main,
    createBot,
    updateBot,
    deleteBot,
    save,
  }
}