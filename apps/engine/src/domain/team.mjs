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
  workspace: null,
  sections: [],
})

const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

// Preferences arrive as patches: nested appearance fields merge, arrays and scalars
// replace, and a null theme entry removes a user theme.
function mergeInto(current, patch, { themes = false } = {}) {
  if (!plain(current) || !plain(patch)) return patch
  const next = { ...current }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    if (themes && value === null) { delete next[key]; continue }
    next[key] = plain(value) && plain(next[key]) ? mergeInto(next[key], value) : value
  }
  return next
}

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
    // rename is atomic on the same volume; a crash leaves the previous file intact.
    writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
    renameSync(tmp, path)
    return state.revision
  }

  const bot = (id) => state.bots.find((entry) => entry.id === id)
  const main = () => bot(state.mainBotId) ?? state.bots[0]
  const workspace = () => state.workspace || main()?.workspace || process.env.OCBOT_WORKSPACE || process.cwd()

  // Two requests at boot (state and chat) would otherwise create two sessions.
  let ensuring = null

  function ensure(defaultWorkspace) {
    ensuring ??= doEnsure(defaultWorkspace).finally(() => { ensuring = null })
    return ensuring
  }

  async function doEnsure(defaultWorkspace) {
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

    const directory = (typeof defaultWorkspace === 'string' && defaultWorkspace) || workspace()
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

  async function createBot({ name, role, color, avatar, sectionId, instructions, workDir, agentPreset, model, effort } = {}) {
    const directory = main()?.workspace || workspace()
    const session = await opencode.createSession({ location: { directory } })
    const id = `bot_${randomBytes(4).toString('hex')}`
    const entry = {
      id,
      name: String(name || 'Bot'),
      role: String(role || 'Member'),
      color: String(color || COLORS[state.bots.length % COLORS.length]),
      sessionId: session.id,
      workspace: typeof workDir === 'string' && workDir.trim() !== '' ? workDir.trim() : directory,
      createdAt: Date.now(),
      ...(typeof instructions === 'string' && instructions !== '' ? { instructions } : {}),
      ...(typeof agentPreset === 'string' && agentPreset !== '' ? { agentPreset } : {}),
      ...(typeof model === 'string' && model !== '' ? { model } : {}),
      ...(typeof effort === 'string' && effort !== '' ? { effort } : {}),
      ...(avatar !== null && typeof avatar === 'object' && !Array.isArray(avatar) ? { avatar } : {}),
      ...(typeof sectionId === 'string' && sectionId !== '' && Array.isArray(state.sections) && state.sections.some((section) => section.id === sectionId) ? { sectionId } : {}),
    }
    state.bots.push(entry)
    if (state.mainBotId === null) state.mainBotId = id
    save()
    return entry
  }

  // Add a Bot bound to an already created session (a fork or an imported session).
  function addBot({ name, role, color, sessionId, workspace: dir, model, effort, source, createdAt } = {}) {
    if (typeof sessionId !== 'string' || sessionId === '') return undefined
    const id = `bot_${randomBytes(4).toString('hex')}`
    const entry = {
      id,
      name: String(name || 'Bot'),
      role: String(role || 'Member'),
      color: String(color || COLORS[state.bots.length % COLORS.length]),
      sessionId,
      parts: [sessionId],
      workspace: dir || main()?.workspace || workspace(),
      createdAt: createdAt ?? Date.now(),
      ...(typeof model === 'string' && model !== '' ? { model } : {}),
      ...(typeof effort === 'string' && effort !== '' ? { effort } : {}),
      ...(source === undefined ? {} : { source }),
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
    for (const key of ['instructions', 'agentPreset', 'codeMode', 'workDir', 'permission', 'description', 'engine']) {
      if (patch[key] === undefined) continue
      if (patch[key] === null || patch[key] === '') delete entry[key]
      else if (typeof patch[key] === 'string') entry[key] = patch[key]
    }
    for (const key of ['pinned', 'hidden', 'private']) {
      if (typeof patch[key] === 'boolean') {
        if (patch[key]) entry[key] = true
        else delete entry[key]
      }
    }
    if (patch.avatar === null) delete entry.avatar
    else if (patch.avatar !== null && typeof patch.avatar === 'object' && !Array.isArray(patch.avatar)) entry.avatar = patch.avatar
    if (patch.sectionId === null || patch.sectionId === '') delete entry.sectionId
    else if (typeof patch.sectionId === 'string') {
      if (Array.isArray(state.sections) && state.sections.some((section) => section.id === patch.sectionId)) entry.sectionId = patch.sectionId
      else if (patch.sectionId !== undefined) throw Object.assign(new Error('Unknown section'), { code: 'bot/invalid' })
    }
    if (Array.isArray(patch.extraDirs)) entry.extraDirs = patch.extraDirs.map(String).filter(Boolean)
    else if (patch.extraDirs === null) delete entry.extraDirs
    if (patch.effort === null) delete entry.effort
    else if (typeof patch.effort === 'string') entry.effort = patch.effort
    if (patch.background === null) delete entry.background
    else if (patch.background !== undefined) entry.background = patch.background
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

  function setPrefs(patch = {}) {
    if (!plain(patch)) return state.prefs
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue
      if (key === 'themes') {
        const current = plain(state.prefs.themes) ? state.prefs.themes : {}
        state.prefs.themes = mergeInto(current, plain(value) ? value : {}, { themes: true })
        continue
      }
      state.prefs[key] = plain(value) && plain(state.prefs[key]) ? mergeInto(state.prefs[key], value) : value
    }
    save()
    return state.prefs
  }

  function setMain(botId) {
    const entry = bot(botId)
    if (!entry) return undefined
    state.mainBotId = entry.id
    save()
    return entry
  }

  function setWorkspace(directory) {
    state.workspace = String(directory ?? '')
    save()
    return state.workspace
  }

  function setRoomBackground(roomId, background) {
    const room = state.rooms.find((entry) => entry.id === roomId || entry.sessionId === roomId)
    if (room === undefined) return undefined
    if (background === null) delete room.background
    else room.background = background
    save()
    return room
  }

  return {
    get state() { return state },
    get revision() { return state.revision },
    ensure,
    bot,
    main,
    workspace,
    createBot,
    addBot,
    updateBot,
    deleteBot,
    setPrefs,
    setMain,
    setWorkspace,
    setRoomBackground,
    save,
  }
}
