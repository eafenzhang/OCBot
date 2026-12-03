// A per-session follow: an opening snapshot with a cursor, then durable events, then
// live frames. The skeleton sends an empty opening so the UI can mount and show its
// own empty state; the projector lands in domain/sessions.mjs.

import { randomUUID } from 'node:crypto'

const KEEPALIVE_MS = 25_000

export function connectSession(req, res, { id, after = 0 }) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  })

  const opening = {
    type: 'opening',
    sessionId: id,
    cursor: { seq: after },
    events: [],
  }
  res.write(`event: frame\ndata: ${JSON.stringify(opening)}\n\n`)

  const timer = setInterval(() => { res.write(': keepalive\n\n') }, KEEPALIVE_MS)
  const close = () => {
    clearInterval(timer)
    res.end()
  }
  req.on('close', close)
  res.on('error', close)

  return { close, token: randomUUID() }
}