// One place knows opencode's routes. When opencode moves, only this file changes.
// No SDK dependency: the routes are stable HTTP, and a dependency would pin us twice.

export function createOpencodeClient({ url, auth }) {
  const base = url.replace(/\/+$/, '')

  const request = async (path, { method = 'GET', body, signal } = {}) => {
    const headers = { accept: 'application/json' }
    if (auth) headers.authorization = auth
    if (body !== undefined) headers['content-type'] = 'application/json'
    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })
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
    createSession: (body) => request('/session', { method: 'POST', body }),
    getSession: (id) => request(`/session/${encodeURIComponent(id)}`),
    deleteSession: (id) => request(`/session/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    listMessages: (id, params = '') => request(`/session/${encodeURIComponent(id)}/message${params}`),
    prompt: (id, body, signal) =>
      request(`/session/${encodeURIComponent(id)}/prompt`, { method: 'POST', body, signal }),
    interrupt: (id) => request(`/session/${encodeURIComponent(id)}/interrupt`, { method: 'POST' }),
    providers: () => request('/config/providers'),
    events: (signal) => fetch(`${base}/event`, {
      headers: { accept: 'text/event-stream', ...(auth ? { authorization: auth } : {}) },
      signal,
    }),
  }
}