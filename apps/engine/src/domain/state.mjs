// The `state` DTO DS Bot's roster reads. Keep it small: every extra field here becomes a
// compatibility promise. Fields the UI can default are left out on purpose.

const PROVIDER_NAMES = {
  opencode: 'Default / OpenCode',
  'opencode-go': 'OpenCode Go',
  deepseek: 'DeepSeek',
}

// opencode names its reasoning levels as plain strings; the picker wants { id, name }.
const EFFORT_NAMES = { off: 'Off', none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }
export const effortList = (levels) => (Array.isArray(levels) ? levels : [])
  .filter((level) => typeof level === 'string' && level !== '')
  .map((level) => ({ id: level, name: EFFORT_NAMES[level] ?? level }))

export function modelRefOf(model) {
  if (typeof model === 'string' && model.includes('/')) return model
  if (!model || typeof model.id !== 'string' || typeof model.providerID !== 'string') return undefined
  return `${model.providerID}/${model.id}`
}

export function modelEntry(ref, name) {
  if (typeof ref !== 'string' || !ref.includes('/')) return undefined
  const slash = ref.indexOf('/')
  const provider = ref.slice(0, slash)
  const id = ref.slice(slash + 1)
  return {
    ref,
    provider,
    providerName: PROVIDER_NAMES[provider] ?? provider,
    name: name ?? id,
    model: id,
    needsKey: false,
  }
}

export function modelsOf(model) {
  const entry = modelEntry(modelRefOf(model))
  return entry === undefined ? [] : [entry]
}

export function botView(bot, model, efforts = []) {
  return {
    id: bot.id,
    name: bot.name,
    role: bot.role,
    color: bot.color,
    sessionId: bot.sessionId,
    parts: [bot.sessionId],
    tasks: [],
    status: 'idle',
    createdAt: bot.createdAt,
    ...(model === undefined ? {} : { model }),
    avatar: bot.avatar ?? null,
    workDir: bot.workDir ?? '',
    extraDirs: Array.isArray(bot.extraDirs) ? bot.extraDirs : [],
    instructions: bot.instructions ?? '',
    ...(bot.agentPreset === undefined ? {} : { agentPreset: bot.agentPreset }),
    ...(bot.codeMode === undefined ? {} : { codeMode: bot.codeMode }),
    ...(bot.pinned === true ? { pinned: true } : {}),
    ...(typeof bot.pinOrder === 'number' ? { pinOrder: bot.pinOrder } : {}),
    ...(bot.hidden === true ? { hidden: true } : {}),
    ...(bot.private === true ? { private: true } : {}),
    ...(bot.background === undefined ? {} : { background: bot.background }),
    ...(bot.sectionId === undefined ? {} : { sectionId: bot.sectionId }),
    effort: bot.effort ?? null,
    efforts,
  }
}

export function buildState(team, { model, models = [], approvals = [], questions = {}, sideChats = {} } = {}) {
  const ref = modelRefOf(model)
  const main = team.main()
  const bots = team.state.bots.map((bot) => {
    const own = ref ?? bot.model
    const entry = models.find((model) => model.ref === own)
    return botView(bot, own, effortList(entry?.efforts))
  })

  // A model the session ran on but the catalog no longer offers still has to appear,
  // or the picker shows nothing selected.
  const list = models.map((entry) => (
    entry?.efforts === undefined ? entry : { ...entry, reasoning: { efforts: effortList(entry.efforts) } }
  ))
  if (ref !== undefined && !list.some((entry) => entry.ref === ref)) {
    const fallback = modelEntry(ref)
    if (fallback !== undefined) list.unshift(fallback)
  }

  // `pull.js` only applies `work` when `liveKey` changes; a new approval must move it.
  const approvalKey = approvals.map((entry) => entry.id).join(',')
  const questionKey = Object.values(questions).map((entry) => entry.id).join(',')

  return {
    revision: team.revision,
    modelsKey: ref ?? 'none',
    liveKey: `rev-${team.revision}:a${approvalKey}:q${questionKey}`,
    mainBotId: main?.id ?? null,
    mainBotIds: main ? [main.id] : [],
    bots,
    // Local memory store (domain/memory.mjs).
    memory: true,
    rooms: team.state.rooms.map((room) => ({
      id: room.id,
      name: room.name,
      admin: room.admin,
      members: room.members,
      mode: room.mode,
      notice: room.notice,
      createdAt: room.createdAt,
      sessionId: room.sessionId,
      ownParts: [room.sessionId],
      parts: room.members.map((botId) => team.bot(botId)?.sessionId).filter(Boolean),
      todos: Array.isArray(room.todos) ? room.todos : [],
      ...(room.background === undefined ? {} : { background: room.background }),
      avatar: room.avatar ?? null,
      ...(room.pinned === true ? { pinned: true } : {}),
      ...(room.hidden === true ? { hidden: true } : {}),
      ...(typeof room.pinOrder === 'number' ? { pinOrder: room.pinOrder } : {}),
      ...(room.sectionId === undefined ? {} : { sectionId: room.sectionId }),
    })),
    agents: [],
    sections: Array.isArray(team.state.sections) ? team.state.sections : [],
    // The sidebar indexes these directly; an absent map is a crash, not a default.
    exchangeTurns: {},
    sideChats,
    btwCards: {},
    botTails: {},
    models: list,
    questions,
    prefs: team.state.prefs ?? {},
    // The sidebar, header and approval cards read this map directly.
    work: {
      approvals,
      waiting: {},
      bots: {},
      agents: {},
      rooms: {},
      delegations: {},
      turns: {},
      steered: {},
      paused: [],
      canBackground: {},
    },
  }
}