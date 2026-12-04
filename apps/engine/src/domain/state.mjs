// The `state` DTO DS Bot's roster reads. Keep it small: every extra field here becomes a
// compatibility promise. Fields the UI can default are left out on purpose.

const PROVIDER_NAMES = {
  opencode: 'Default / OpenCode',
  'opencode-go': 'OpenCode Go',
  deepseek: 'DeepSeek',
}

export function modelRefOf(model) {
  if (!model || typeof model.id !== 'string' || typeof model.providerID !== 'string') return undefined
  return `${model.providerID}/${model.id}`
}

export function modelsOf(model) {
  const ref = modelRefOf(model)
  if (!ref) return []
  return [{
    ref,
    provider: model.providerID,
    providerName: PROVIDER_NAMES[model.providerID] ?? model.providerID,
    name: model.id,
    model: model.id,
    needsKey: false,
  }]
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

export function buildState(team, { model } = {}) {
  const ref = modelRefOf(model)
  const bots = team.state.bots.map((bot) => botView(bot, ref))
  const main = team.main()
  return {
    revision: team.revision,
    modelsKey: ref ?? 'none',
    liveKey: `rev-${team.revision}`,
    mainBotId: main?.id ?? null,
    mainBotIds: main ? [main.id] : [],
    bots,
    rooms: [],
    agents: [],
    sections: [],
    // The sidebar indexes these directly; an absent map is a crash, not a default.
    exchangeTurns: {},
    botTails: {},
    models: modelsOf(model),
    prefs: team.state.prefs ?? {},
  }
}