// One place knows opencode's routes. When opencode moves, only this file changes.
// No SDK dependency: the routes are stable HTTP, and a dependency would pin us twice.

const locationQuery = (directory) => (
  typeof directory === 'string' && directory !== ''
    ? `?location[directory]=${encodeURIComponent(directory)}`
    : ''
)

export function createOpencodeClient({ url, auth }) {
  // Every route below is under the server's `/api` prefix; `/` is its own web app.
  const base = url.replace(/\/+$/, '') + '/api'

  const request = async (path, { method = 'GET', body, signal } = {}) => {
    const headers = { accept: 'application/json' }
    if (auth) headers.authorization = auth
    if (body !== undefined) headers['content-type'] = 'application/json'
    // A dead opencode is a different failure from a bad request: callers map
    // `opencode/network` to bot/unavailable so the window can say "engine offline".
    let response
    try {
      response = await fetch(`${base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      })
    } catch (error) {
      throw Object.assign(new Error('opencode is unreachable'), { code: 'opencode/network', cause: error })
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw Object.assign(new Error(`opencode ${method} ${path} -> ${response.status}`), {
        code: 'opencode/http',
        status: response.status,
        detail,
      })
    }
    if (response.status === 204) return undefined
    const text = await response.text().catch(() => '')
    if (text.trim() === '') return undefined
    try { return JSON.parse(text) } catch { return text }
  }

  return {
    base,
    request,
    health: () => request('/app'),
    listSessions: () => request('/session'),
    // The server wraps payloads as `{ data }`; callers want the session itself.
    createSession: async (body) => {
      const answer = await request('/session', { method: 'POST', body })
      return answer?.data ?? answer
    },
    getSession: async (id) => {
      const answer = await request(`/session/${encodeURIComponent(id)}`)
      return answer?.data ?? answer
    },
    deleteSession: (id) => request(`/session/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    listMessages: (id, params = '') => request(`/session/${encodeURIComponent(id)}/message${params}`),
    prompt: (id, body, signal) =>
      request(`/session/${encodeURIComponent(id)}/prompt`, { method: 'POST', body, signal }),
    interrupt: (id) => request(`/session/${encodeURIComponent(id)}/interrupt`, { method: 'POST' }),
    replyForm: (sessionId, formId, answer) => request(
      `/session/${encodeURIComponent(sessionId)}/form/${encodeURIComponent(formId)}/reply`,
      { method: 'POST', body: { answer } },
    ),
    cancelForm: (sessionId, formId) => request(
      `/session/${encodeURIComponent(sessionId)}/form/${encodeURIComponent(formId)}`,
      { method: 'DELETE' },
    ),
    moveSession: (sessionId, directory) => request(`/session/${encodeURIComponent(sessionId)}/move`, {
      method: 'POST',
      body: { directory },
    }),
    replyPermission: (sessionId, requestId, decision) => request(
      `/session/${encodeURIComponent(sessionId)}/permission/${encodeURIComponent(requestId)}/reply`,
      { method: 'POST', body: { decision } },
    ),
    switchModel: (id, { providerID, modelID, variant }) => request(`/session/${encodeURIComponent(id)}/model`, {
      method: 'POST',
      body: { model: { providerID, id: modelID, ...(variant ? { variant } : {}) } },
    }),
    sessionDiff: (id) => request(`/session/${encodeURIComponent(id)}/diff`),
    commands: () => request('/command'),
    runCommand: (id, body) => request(`/session/${encodeURIComponent(id)}/command`, { method: 'POST', body }),
    agents: () => request('/agent'),
    setAgent: (id, agent) => request(`/session/${encodeURIComponent(id)}/agent`, { method: 'POST', body: { agent } }),
    stageRevert: (id, body) => request(`/session/${encodeURIComponent(id)}/revert/stage`, { method: 'POST', body }),
    commitRevert: (id) => request(`/session/${encodeURIComponent(id)}/revert/commit`, { method: 'POST' }),
    compactSession: (id, body) => request(`/session/${encodeURIComponent(id)}/compact`, { method: 'POST', body }),
    providers: () => request('/config/providers'),
    forkSession: async (id, body = {}) => {
      const answer = await request(`/session/${encodeURIComponent(id)}/fork`, { method: 'POST', body })
      return answer?.data ?? answer
    },
    exportSession: async (id) => {
      const answer = await request(`/experimental/session/${encodeURIComponent(id)}/export`)
      return answer?.data ?? answer
    },
    importSession: async (body) => {
      const answer = await request('/experimental/session/import', { method: 'POST', body })
      return answer?.data ?? answer
    },
    contextUsage: async (id) => {
      const answer = await request(`/experimental/session/${encodeURIComponent(id)}/context/usage`)
      return answer?.data ?? answer
    },
    vcsStatus: (directory) => request('/vcs/status' + locationQuery(directory)),
    vcsBranch: (directory) => request('/vcs/branch' + locationQuery(directory)),
    vcsDiff: (directory) => request('/vcs/diff' + locationQuery(directory)),
    worktrees: async () => {
      const answer = await request('/worktree')
      return Array.isArray(answer) ? answer : (answer?.data ?? [])
    },
    createWorktree: (body) => request('/worktree', { method: 'POST', body }),
    removeWorktree: (body) => request('/worktree', { method: 'DELETE', body }),
    savedPermissions: async () => {
      const answer = await request('/permission/saved')
      return answer?.data ?? answer
    },
    updateSavedPermission: (id, body) => request(`/permission/saved/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
    removeSavedPermission: (id) => request(`/permission/saved/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    permissionRequests: async () => {
      const answer = await request('/permission/request')
      return answer?.data ?? answer
    },
    activateSkill: (id, body) => request(`/experimental/session/${encodeURIComponent(id)}/skill`, { method: 'POST', body }),
    sessionInbox: async (id) => {
      const answer = await request(`/session/${encodeURIComponent(id)}/inbox`)
      return answer?.data ?? answer
    },
    updateInbox: (id, itemId, body) => request(`/session/${encodeURIComponent(id)}/inbox/${encodeURIComponent(itemId)}`, { method: 'PATCH', body }),
    deleteInbox: (id, itemId) => request(`/session/${encodeURIComponent(id)}/inbox/${encodeURIComponent(itemId)}`, { method: 'DELETE' }),
    automations: async (query = '') => {
      const answer = await request('/experimental/automation' + query)
      return answer?.data ?? answer
    },
    createAutomation: (body) => request('/experimental/automation', { method: 'POST', body }),
    updateAutomation: (id, body) => request(`/experimental/automation/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
    deleteAutomation: (id) => request(`/experimental/automation/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    automationAction: (id, action) => request(`/experimental/automation/${encodeURIComponent(id)}/${action}`, { method: 'POST' }),
    jobs: async (query = '') => {
      const answer = await request('/experimental/job' + query)
      return answer?.data ?? answer
    },
    cancelJob: (id) => request(`/experimental/job/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
    fsFind: async (query) => {
      const answer = await request('/fs/find' + query)
      return answer?.data ?? answer
    },
    fsWrite: (body) => request('/experimental/fs/write', { method: 'POST', body }),
    blobContent: async (id) => {
      let response
      try {
        response = await fetch(`${base}/experimental/blob/${encodeURIComponent(id)}/content`, {
          headers: auth ? { authorization: auth } : {},
        })
      } catch (error) {
        throw Object.assign(new Error('opencode is unreachable'), { code: 'opencode/network', cause: error })
      }
      if (!response.ok) {
        const detail = await response.text().catch(() => '')
        throw Object.assign(new Error(`opencode GET blob content -> ${response.status}`), {
          code: response.status >= 500 ? 'opencode/network' : 'opencode/http',
          status: response.status,
          detail,
        })
      }
      const mime = (response.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim()
      const bytes = Buffer.from(await response.arrayBuffer())
      return { mime, bytes }
    },
    events: (signal) => fetch(`${base}/event`, {
      headers: { accept: 'text/event-stream', ...(auth ? { authorization: auth } : {}) },
      signal,
    }),
  }
}