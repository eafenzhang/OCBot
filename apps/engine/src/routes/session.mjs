// A per-session follow: a snapshot with the committed history, then every new event in
// order. opencode has no cursor for us, so we re-project the log and emit what is past
// the last seq. That is O(n^2) over a long session and fine for the vertical slice;
// the proper version keeps a part-level cursor.

import { projectEvents } from '../domain/project.mjs'

const POLL_MS = 1000
const KEEPALIVE_MS = 25_000

export function connectSession(req, res, { id, ctx }) {
  const { opencode } = ctx

  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  })
  res.write(': connected\n\n')

  let closed = false
  let lastSeq = -1
  let timer = null
  let keep = null

  const write = (event, data) => {
    if (!closed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  const poll = async () => {
    if (closed) return
    let messages
    try {
      const page = await opencode.listMessages(id, '?limit=200&order=asc')
      messages = page.data ?? []
    } catch (error) {
      if (error?.status === 404) {
        write('error', { code: 'bot/not-found', message: 'Session not found' })
        close()
        return
      }
      return
    }

    const events = projectEvents(messages)
    for (const event of events) {
      // The follow protocol carries every payload as a `frame`; its `type` says which.
      if (event.seq > lastSeq) write('frame', { type: 'event', event })
    }
    lastSeq = Math.max(lastSeq, ...events.map((event) => event.seq), -1)
  }

  const snapshot = async () => {
    let messages = []
    try {
      const page = await opencode.listMessages(id, '?limit=200&order=asc')
      messages = page.data ?? []
    } catch (error) {
      write('error', { code: error?.status === 404 ? 'bot/not-found' : 'bot/error', message: error?.message ?? 'Session read failed' })
      close()
      return
    }

    const events = projectEvents(messages)
    lastSeq = Math.max(-1, ...events.map((event) => event.seq))
    write('frame', {
      type: 'snapshot',
      header: { id },
      cursor: lastSeq,
      records: events.map((event) => ({ event })),
      hasMore: false,
      projections: null,
      assistantStream: { revision: 0 },
    })
  }

  const close = () => {
    if (closed) return
    closed = true
    if (timer !== null) clearInterval(timer)
    if (keep !== null) clearInterval(keep)
    res.end()
    write('end', {})
  }

  req.on('close', close)
  res.on('error', close)

  void snapshot().then(() => {
    if (closed) return
    timer = setInterval(() => { void poll() }, POLL_MS)
    keep = setInterval(() => { if (!closed) res.write(': keepalive\n\n') }, KEEPALIVE_MS)
  })
}