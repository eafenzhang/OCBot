// DS Bot's native Scheduled tasks UI, backed by opencode automations.
//
// The DS Bot panel speaks in its own task shape (at/every/daily/weekly, one prompt per
// task); opencode stores automations with at/every/cron triggers. This module maps one
// onto the other so the existing Settings page, Bot card and composer shortcut work.

const MAX_TITLE = 120

const invalid = (message) => Object.assign(new Error(message), { code: 'bot/invalid' })

const parseEverySeconds = (text) => {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(second|minute|hour|day|week)s?\s*$/i.exec(String(text ?? ''))
  if (match === null) return 3600
  const amount = Number(match[1]) || 1
  const unit = match[2].toLowerCase()
  const factor = unit === 'second' ? 1 : unit === 'minute' ? 60 : unit === 'hour' ? 3600 : unit === 'day' ? 86400 : 604800
  return Math.max(1, Math.round(amount * factor))
}

const parseClock = (time) => {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(time ?? '').trim())
  if (match === null) throw invalid('Pick a time of day')
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) throw invalid('Pick a time of day')
  return { hour, minute }
}

const cronDays = (weekdays) => {
  const list = Array.isArray(weekdays) ? weekdays.map(Number).filter((day) => Number.isInteger(day) && day >= 1 && day <= 7) : []
  if (list.length === 0) throw invalid('Pick at least one day')
  // DS Bot numbers Monday=1 .. Sunday=7; cron numbers Sunday=0 .. Saturday=6.
  return [...new Set(list.map((day) => (day === 7 ? 0 : day)))].sort().join(',')
}

export function createSchedules({ team, opencode, log }) {
  const ownerOf = (automation) => {
    const sessionId = String(automation?.sessionID ?? '')
    const bot = team.state.bots.find((entry) => entry.sessionId === sessionId)
    if (bot !== undefined) return { sessionId, botId: bot.id }
    const room = team.state.rooms.find((entry) => entry.sessionId === sessionId || entry.id === sessionId)
    if (room !== undefined) return { sessionId, roomId: room.id }
    return undefined
  }

  const viewOf = (automation, owner) => {
    const trigger = automation?.trigger ?? {}
    const nextDueAt = Number(automation?.nextDueAt)
    const now = Date.now()
    const base = {
      id: String(automation?.id ?? ''),
      title: String(automation?.name ?? ''),
      prompt: automation?.action?.type === 'prompt' ? String(automation.action.prompt ?? '') : '',
      sessionId: owner.sessionId,
      ...(owner.botId === undefined ? {} : { botId: owner.botId }),
      ...(owner.roomId === undefined ? {} : { roomId: owner.roomId }),
      status: automation?.status === 'paused' ? 'paused' : automation?.status === 'done' ? 'done' : 'active',
      ...(typeof automation?.tz === 'string' && automation.tz !== '' ? { timeZone: automation.tz } : {}),
      ...(Number.isFinite(Number(automation?.lastRunAt)) && Number(automation.lastRunAt) > 0 ? { lastRunAt: Number(automation.lastRunAt) } : {}),
      ...(Number.isFinite(Number(automation?.runCount)) ? { runCount: Number(automation.runCount) } : {}),
      ...(typeof automation?.lastOutcome === 'string' ? { lastOutcome: automation.lastOutcome } : {}),
      ...(typeof automation?.lastOutput === 'string' && automation.lastOutput !== '' ? { lastSummary: automation.lastOutput.slice(0, 300) } : {}),
    }
    if (trigger.type === 'at') {
      const at = Date.parse(trigger.at)
      const scheduledAt = Number.isFinite(at) ? at : (Number.isFinite(nextDueAt) ? nextDueAt : now)
      return { ...base, kind: 'at', scheduledAt: new Date(scheduledAt).toISOString(), state: base.status === 'paused' ? 'paused' : (scheduledAt <= now ? 'overdue' : 'scheduled') }
    }
    if (trigger.type === 'every') {
      const seconds = parseEverySeconds(trigger.every)
      const scheduledAt = Number.isFinite(nextDueAt) ? nextDueAt : now + seconds * 1000
      return {
        ...base, kind: 'every', everySeconds: seconds,
        scheduledAt: new Date(scheduledAt).toISOString(),
        state: base.status === 'paused' ? 'paused' : (scheduledAt <= now ? 'overdue' : 'scheduled'),
      }
    }
    if (trigger.type === 'cron') {
      const expression = String(trigger.cron ?? '').trim()
      const parts = expression.split(/\s+/)
      const minute = Number(parts[0])
      const hour = Number(parts[1])
      const dayField = parts[4] ?? '*'
      const scheduledAt = Number.isFinite(nextDueAt) ? nextDueAt : now + 60_000
      const state = base.status === 'paused' ? 'paused' : (scheduledAt <= now ? 'overdue' : 'scheduled')
      const hasClock = Number.isInteger(hour) && hour >= 0 && hour <= 23 && Number.isInteger(minute) && minute >= 0 && minute <= 59
      const time = hasClock ? String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0') + ':00' : '09:00:00'
      if (dayField === '*' && hasClock) {
        return { ...base, kind: 'daily', time, scheduledAt: new Date(scheduledAt).toISOString(), state }
      }
      if (dayField !== '*' && hasClock && /^[0-6](,[0-6])*$/.test(dayField)) {
        const days = dayField.split(',').map((value) => {
          const day = Number(value)
          return day === 0 ? 7 : day
        }).sort((a, b) => a - b)
        return { ...base, kind: 'weekly', time, weekdays: days, scheduledAt: new Date(scheduledAt).toISOString(), state }
      }
      return { ...base, kind: 'cron', expression, scheduledAt: new Date(scheduledAt).toISOString(), state }
    }
    return { ...base, kind: 'cron', expression: '', scheduledAt: new Date(now + 60_000).toISOString(), state: base.status === 'paused' ? 'paused' : 'scheduled' }
  }

  async function view() {
    const rows = await opencode.automations().catch(() => [])
    const tasks = []
    for (const automation of Array.isArray(rows) ? rows : []) {
      const owner = ownerOf(automation)
      if (owner === undefined) continue
      tasks.push(viewOf(automation, owner))
    }
    tasks.sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt)) || String(a.id).localeCompare(String(b.id)))
    return { available: true, canPause: true, scriptAvailable: false, tasks }
  }

  async function create(body) {
    const target = String(body.target ?? '')
    const bot = team.bot(target) ?? team.state.bots.find((entry) => entry.sessionId === target)
    if (bot === undefined) {
      if (team.state.rooms.some((entry) => entry.id === target)) throw invalid('Group chat scheduled tasks are not supported on this host yet')
      throw invalid('No such Bot')
    }
    const title = String(body.title ?? '').trim()
    const prompt = String(body.prompt ?? '').trim()
    if (title === '') throw invalid('Give the task a name')
    if (title.length > MAX_TITLE) throw invalid('Keep the name under ' + MAX_TITLE + ' characters')
    if (prompt === '') throw invalid('Say what the Bot should do')
    const when = body.when !== null && typeof body.when === 'object' ? body.when : {}
    let trigger
    if (when.kind === 'at') {
      const at = String(when.at ?? '').trim()
      if (at === '' || !Number.isFinite(Date.parse(at))) throw invalid('Pick a date and time')
      trigger = { type: 'at', at }
    } else if (when.kind === 'every') {
      const minutes = Number(when.minutes)
      if (!Number.isFinite(minutes) || minutes < 1) throw invalid('Pick an interval')
      trigger = { type: 'every', every: Math.round(minutes) + ' minutes' }
    } else if (when.kind === 'daily') {
      const { hour, minute } = parseClock(when.time)
      trigger = { type: 'cron', cron: minute + ' ' + hour + ' * * *', ...(typeof when.timeZone === 'string' && when.timeZone !== '' ? { tz: when.timeZone } : {}) }
    } else if (when.kind === 'weekly') {
      const { hour, minute } = parseClock(when.time)
      trigger = { type: 'cron', cron: minute + ' ' + hour + ' * * ' + cronDays(when.weekdays), ...(typeof when.timeZone === 'string' && when.timeZone !== '' ? { tz: when.timeZone } : {}) }
    } else {
      throw invalid('Pick when the task should run')
    }
    const created = await opencode.createAutomation({
      sessionID: bot.sessionId,
      directory: bot.workspace || team.workspace(),
      name: title,
      trigger,
      action: { type: 'prompt', prompt },
    })
    log('info', 'schedule created', { id: created?.id ?? created?.data?.id, sessionId: bot.sessionId })
    return view()
  }

  async function remove(body) {
    const id = String(body.id ?? '').trim()
    if (id === '') throw invalid('No such task')
    await opencode.deleteAutomation(id)
    return view()
  }

  async function pause(body) {
    const id = String(body.id ?? '').trim()
    if (id === '') throw invalid('No such task')
    await opencode.automationAction(id, body.active === true ? 'resume' : 'pause')
    return view()
  }

  async function run(body) {
    const id = String(body.id ?? '').trim()
    if (id === '') throw invalid('No such task')
    if (body.dryRun === true) {
      return { result: { outcome: 'noop', summary: 'Dry run is not supported here' }, view: await view() }
    }
    await opencode.automationAction(id, 'run')
    return { result: { outcome: 'triggered', summary: 'Started' }, view: await view() }
  }

  return { view, create, remove, pause, run }
}
