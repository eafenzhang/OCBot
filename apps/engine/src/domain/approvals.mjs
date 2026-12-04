// opencode's permission requests, in the shape DS Bot's approval cards read.
//
//   permission.asked   -> add to the pending list; `state.work.approvals` shows it
//   permission.replied -> remove it
//   approval-answer    -> POST /api/session/:id/permission/:request/reply
//
// opencode's decisions are `once` / `always` / `reject`; DS Bot's buttons send
// `allow` / `always` / `reject`.

const DECISIONS = { allow: 'once', always: 'always', reject: 'reject' }

export function createApprovals({ team, opencode, log }) {
  const pending = new Map()

  const requestIdOf = (event) => {
    const data = event?.data ?? {}
    return data.id ?? data.requestID ?? data.permissionID
  }

  const botIdOf = (sessionId) => {
    const bot = team.state.bots.find((entry) => entry.sessionId === sessionId)
    return bot?.id ?? team.main()?.id
  }

  function handle(event) {
    if (event?.type === 'permission.asked') {
      const data = event.data ?? {}
      const id = requestIdOf(event)
      if (typeof id !== 'string' || id === '') return
      pending.set(id, {
        id,
        sessionId: String(data.sessionID ?? ''),
        action: String(data.action ?? 'tool'),
        resources: Array.isArray(data.resources) ? data.resources.map(String) : [],
        save: Array.isArray(data.save) ? data.save.map(String) : [],
        at: Number(event.created) || Date.now(),
      })
      log('info', 'permission asked', { id, sessionId: data.sessionID, action: data.action })
      return
    }

    if (event?.type === 'permission.replied') {
      const id = requestIdOf(event)
      if (typeof id === 'string' && pending.delete(id)) {
        log('info', 'permission replied', { id, decision: event.data?.decision })
      }
    }
  }

  // A request can predate this engine process (a restart, a reconnect). The session's
  // own list is the source for those; the live events keep it current after that.
  async function sync(sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') return
    try {
      const answer = await opencode.request(`/session/${encodeURIComponent(sessionId)}/permission`)
      const rows = Array.isArray(answer?.data) ? answer.data : Array.isArray(answer) ? answer : []
      for (const row of rows) {
        const id = row?.id
        if (typeof id !== 'string' || id === '' || pending.has(id)) continue
        pending.set(id, {
          id,
          sessionId: String(row.sessionID ?? sessionId),
          action: String(row.action ?? 'tool'),
          resources: Array.isArray(row.resources) ? row.resources.map(String) : [],
          save: Array.isArray(row.save) ? row.save.map(String) : [],
          at: Date.now(),
        })
      }
    } catch { /* the live stream is enough when this route is unavailable */ }
  }

  function view() {
    return [...pending.values()].map((entry) => ({
      id: entry.id,
      sessionId: entry.sessionId,
      ...(botIdOf(entry.sessionId) === undefined ? {} : { botId: botIdOf(entry.sessionId) }),
      tool: entry.action,
      detail: entry.resources.length > 0 ? { text: entry.resources.join(', ') } : {},
      at: entry.at,
      // The card offers "Always allow" only when opencode gave a save scope. The label
      // helper knows DSH's extra-dir shape; this kind is deliberately unlabelled.
      ...(entry.save.length > 0 ? { alwaysAllow: { kind: 'save', patterns: entry.save } } : {}),
      answerable: true,
    }))
  }

  function drop(id) {
    pending.delete(String(id ?? ''))
  }

  function answer(id, choice) {
    const entry = pending.get(String(id ?? ''))
    if (entry === undefined) return undefined
    const decision = DECISIONS[choice]
    if (decision === undefined) return undefined
    return { sessionId: entry.sessionId, requestId: entry.id, decision }
  }

  return { handle, sync, view, drop, answer }
}