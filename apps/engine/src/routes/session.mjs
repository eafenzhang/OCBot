// A per-session follow: a snapshot with the committed history, durable events in order,
// and the reply being written as `assistant-stream` frames.
//
// Two sources, one protocol:
//   · polling the message log gives committed history (and survives any event gap);
//   · the engine's shared `opencode /api/event` hub gives real token deltas.
//
// The UI owns the frame protocol (app/ui/src/api.js + session-log.js): every payload is
// an SSE `frame` event whose `type` is `snapshot`, `event` or `assistant-stream`.

import { messageText, projectEvents } from '../domain/project.mjs'

const IDLE_POLL_MS = 1000
const KEEPALIVE_MS = 25_000

export function connectSession(req, res, { id, ctx }) {
  const { opencode, hub } = ctx

  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  })
  res.write(': connected\n\n')

  let closed = false
  let lastSeq = -1
  let committedTurn = 0
  let timer = null
  let keep = null
  let unsubscribe = null
  let active = null
  let streamRevision = 0

  const write = (type, data) => {
    if (!closed) res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)
  }
  const frame = (payload) => write('frame', payload)

  const finishStream = () => {
    if (active === null) return
    streamRevision += 1
    frame({
      type: 'assistant-stream',
      frame: {
        type: 'end',
        attemptId: active.attemptId,
        turn: active.turn,
        step: 0,
        index: active.next,
        revision: streamRevision,
      },
    })
    active = null
  }

  const startStream = (attemptId, partial) => {
    streamRevision += 1
    active = {
      attemptId,
      turn: committedTurn,
      next: 0,
      text: partial ?? '',
    }
    // A reconnect can land mid-reply: the snapshot carries what was written so far.
    const stream = partial
      ? [{ type: 'chunk', time: Date.now(), chunk: { type: 'text-delta', index: 0, text: partial } }]
      : []
    frame({
      type: 'assistant-stream',
      frame: {
        type: 'start',
        attemptId,
        turn: active.turn,
        step: 0,
        startedAfterSeq: lastSeq,
        revision: streamRevision,
        stream,
      },
    })
  }

  const pushDelta = (attemptId, delta) => {
    if (typeof delta !== 'string' || delta === '') return
    if (active === null || active.attemptId !== attemptId) {
      if (active !== null) finishStream()
      startStream(attemptId, '')
    }
    streamRevision += 1
    frame({
      type: 'assistant-stream',
      frame: {
        type: 'chunk',
        attemptId,
        turn: active.turn,
        step: 0,
        index: active.next,
        revision: streamRevision,
        chunk: { type: 'text-delta', index: 0, text: delta },
      },
    })
    active.text += delta
    active.next += 1
  }

  const onEvent = (event) => {
    const data = event?.data ?? {}
    if (data.sessionID !== id) return
    switch (event.type) {
      case 'session.text.delta':
        pushDelta(data.assistantMessageID, data.delta)
        break
      case 'session.text.ended':
        // A step can continue after its text; the end of the whole execution closes it.
        break
      case 'session.execution.succeeded':
      case 'session.execution.failed':
      case 'session.execution.interrupted':
        finishStream()
        // The committed message lands with the execution; pick it up now.
        setTimeout(() => { void poll() }, 250)
        break
      default:
        break
    }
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

    // Committed history only: a running assistant message has no `time.completed`;
    // its text arrives as assistant-stream frames instead.
    const committed = messages.filter((m) => m?.type !== 'assistant' || m?.time?.completed)
    // The commit is the authoritative end of a reply: close the writing block even if
    // the execution event was missed (reconnect, event gap, a server that ended quietly).
    if (active !== null && committed.some((m) => m?.id === active.attemptId)) finishStream()
    const events = projectEvents(committed)
    const fresh = events.filter((event) => event.seq > lastSeq)
    for (const event of fresh) frame({ type: 'event', event })
    lastSeq = Math.max(lastSeq, ...events.map((event) => event.seq), -1)
    committedTurn = committed.filter((m) => m?.type === 'user').length

  }

  const schedule = () => {
    if (closed) return
    timer = setTimeout(async () => {
      await poll()
      schedule()
    }, IDLE_POLL_MS)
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

    const committed = messages.filter((m) => m?.type !== 'assistant' || m?.time?.completed)
    const events = projectEvents(committed)
    lastSeq = Math.max(-1, ...events.map((event) => event.seq))
    committedTurn = committed.filter((m) => m?.type === 'user').length
    streamRevision = 0

    const running = messages.at(-1)
    const streaming = running?.type === 'assistant' && !running?.time?.completed
    const partial = streaming ? messageText(running) : ''

    frame({
      type: 'snapshot',
      header: { id },
      cursor: lastSeq,
      records: events.map((event) => ({ event })),
      hasMore: false,
      projections: null,
      assistantStream: {
        revision: 0,
        ...(streaming
          ? {
              activeAttempt: {
                attemptId: running.id,
                turn: committedTurn,
                step: 0,
                nextIndex: 0,
                stream: partial
                  ? [{ type: 'chunk', time: Date.now(), chunk: { type: 'text-delta', index: 0, text: partial } }]
                  : [],
              },
            }
          : {}),
      },
    })

    if (streaming) {
      active = { attemptId: running.id, turn: committedTurn, next: 0, text: partial }
    }
  }

  const close = () => {
    if (closed) return
    closed = true
    if (timer !== null) clearTimeout(timer)
    if (keep !== null) clearInterval(keep)
    unsubscribe?.()
    res.end()
    write('end', {})
  }

  req.on('close', close)
  res.on('error', close)

  unsubscribe = hub.subscribe(id, onEvent)

  void snapshot().then(() => {
    if (closed) return
    keep = setInterval(() => { if (!closed) res.write(': keepalive\n\n') }, KEEPALIVE_MS)
    schedule()
  })
}