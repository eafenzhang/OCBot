// One subscription to opencode's `/api/event` for the whole engine, fanned out per
// session. A follower must not open its own event stream: the server allows a few, and
// every follower would see every session's events anyway.

const MIN_BACKOFF_MS = 500
const MAX_BACKOFF_MS = 5000

export function createHub({ opencode, log, onEvent }) {
  const subscribers = new Map()
  let stopped = false
  let controller = null
  let backoff = MIN_BACKOFF_MS

  const dispatch = (event) => {
    if (onEvent !== undefined) {
      try { onEvent(event) } catch (error) { log('warn', 'hub listener failed', { message: error?.message }) }
    }
    const sessionId = event?.data?.sessionID
    if (typeof sessionId !== 'string') return
    const set = subscribers.get(sessionId)
    if (set === undefined) return
    for (const listener of set) {
      try { listener(event) } catch (error) { log('warn', 'hub listener failed', { message: error?.message }) }
    }
  }

  const read = async (response) => {
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let cut = buffer.indexOf('\n\n')
      while (cut !== -1) {
        const block = buffer.slice(0, cut)
        buffer = buffer.slice(cut + 2)
        cut = buffer.indexOf('\n\n')
        const data = block.split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n')
        if (data === '') continue
        try { dispatch(JSON.parse(data)) } catch { /* keepalive or a comment */ }
      }
    }
  }

  const run = async () => {
    while (!stopped) {
      controller = new AbortController()
      try {
        const response = await opencode.events(controller.signal)
        if (!response.ok) throw new Error(`event stream ${response.status}`)
        backoff = MIN_BACKOFF_MS
        await read(response)
      } catch (error) {
        if (stopped) return
        log('warn', 'event stream lost', { message: error?.message })
      }
      if (stopped) return
      await new Promise((resolve) => setTimeout(resolve, backoff))
      backoff = Math.min(MAX_BACKOFF_MS, backoff * 2)
    }
  }

  return {
    start() { void run() },
    stop() {
      stopped = true
      controller?.abort()
      subscribers.clear()
    },
    subscribe(sessionId, listener) {
      let set = subscribers.get(sessionId)
      if (set === undefined) {
        set = new Set()
        subscribers.set(sessionId, set)
      }
      set.add(listener)
      return () => {
        set.delete(listener)
        if (set.size === 0) subscribers.delete(sessionId)
      }
    },
  }
}