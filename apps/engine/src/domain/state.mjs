// The `state` DTO DS Bot's roster reads. Keep it small: every extra field here becomes a
// compatibility promise. Fields the UI can default are left out on purpose.

const PROVIDER_NAMES = {
  opencode: 'Default / OpenCode',
  'opencode-go': 'OpenCode Go',
  deepseek: 'DeepSeek',
}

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

export function botView(bot, model) {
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
    avatar: null,
    efforts: [],
  }
}

export function buildState(team, { model, models = [], approvals = [], questions = {} } = {}) {
  const ref = modelRefOf(model)
  const bots = team.state.bots.map((bot) => botView(bot, ref ?? bot.model))
  const main = team.main()

  // A model the session ran on but the catalog no longer offers still has to appear,
  // or the picker shows nothing selected.
  const list = [...models]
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
    rooms: [],
    agents: [],
    sections: [],
    // The sidebar indexes these directly; an absent map is a crash, not a default.
    exchangeTurns: {},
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