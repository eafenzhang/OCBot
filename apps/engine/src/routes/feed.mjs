// The feed is a durable, replayable stream: every frame carries `id: <boot>:<seq>` and
// a reconnecting client sends Last-Event-ID or ?after&boot. The ring is shared by every
// connection, and `emit` is how the engine tells all open windows that something changed.

import { randomUUID } from 'node:crypto'

const RING_LIMIT = 512
const KEEPALIVE_MS = 25_000

export function createFeed() {
  const boot = randomUUID()
  let seq = 0
  const ring = []
  const clients = new Set()

  const frame = (res, id, event, data) => {
    res.write(`id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  const emit = (event, data) => {
    seq += 1
    ring.push({ seq, event, data })
    if (ring.length > RING_LIMIT) ring.shift()
    for (const client of clients) frame(client, `${boot}:${seq}`, event, data)
  }

  return {
    boot,
    get seq() { return seq },
    emit,
    connect(req, res, { after, boot: clientBoot } = {}) {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      })
      res.write(': connected\n\n')

      const resumed = clientBoot === boot && Number.isInteger(after) && after <= seq && after >= 0
      res.write(`event: hello\ndata: ${JSON.stringify({
        boot,
        feedSeq: seq,
        revision: 0,
        resumed,
      })}\n\n`)

      if (resumed) {
        for (const entry of ring) {
          if (entry.seq > after) frame(res, `${boot}:${entry.seq}`, entry.event, entry.data)
        }
      }

      clients.add(res)

      const timer = setInterval(() => { res.write(': keepalive\n\n') }, KEEPALIVE_MS)
      const close = () => {
        clearInterval(timer)
        clients.delete(res)
        res.end()
      }
      req.on('close', close)
      res.on('error', close)

      return { emit, close }
    },
  }
}