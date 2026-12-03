// The feed is a durable, replayable stream: every frame carries `id: <boot>:<seq>` and
// a reconnecting client sends Last-Event-ID or ?after&boot. The ring is empty in the
// skeleton, so a resume always degrades to a fresh hello.

import { randomUUID } from 'node:crypto'

const RING_LIMIT = 512
const KEEPALIVE_MS = 25_000

export function createFeed() {
  const boot = randomUUID()
  let seq = 0
  const ring = []

  const push = (res, event, data) => {
    seq += 1
    ring.push({ seq, event, data })
    if (ring.length > RING_LIMIT) ring.shift()
    writeFrame(res, `${boot}:${seq}`, event, data)
  }

  return {
    boot,
    get seq() { return seq },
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
        for (const frame of ring) {
          if (frame.seq > after) writeFrame(res, `${boot}:${frame.seq}`, frame.event, frame.data)
        }
      }

      const timer = setInterval(() => { res.write(': keepalive\n\n') }, KEEPALIVE_MS)
      const close = () => {
        clearInterval(timer)
        res.end()
      }
      req.on('close', close)
      res.on('error', close)

      return { push: (event, data) => push(res, event, data), close }
    },
  }
}

function writeFrame(res, id, event, data) {
  res.write(`id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
}