// One place knows opencode's routes. When opencode moves, only this file changes.
// No SDK dependency: the routes are stable HTTP, and a dependency would pin us twice.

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
    return response.json()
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
    events: (signal) => fetch(`${base}/event`, {
      headers: { accept: 'text/event-stream', ...(auth ? { authorization: auth } : {}) },
      signal,
    }),
  }
}