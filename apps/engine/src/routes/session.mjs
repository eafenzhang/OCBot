// A per-session follow: a snapshot with the committed history, durable events in order,
// and the reply being written as `assistant-stream` frames.
//
// Two sources, one protocol:
//   · polling the message log gives committed history (and survives any event gap);
//   · the engine's shared `opencode /api/event` hub gives real token deltas.
//
// The UI owns the frame protocol (app/ui/src/api.js + session-log.js): every payload is
// an SSE `frame` event whose `type` is `snapshot`, `event` or `assistant-stream`.

import { messageText } from '../domain/project.mjs'

const IDLE_POLL_MS = 1000
const KEEPALIVE_MS = 25_000

// The window may start mid-conversation; the turn count is the highest one it carries.
const turnsIn = (events) =>
  events.reduce((max, event) => (
    event.type === 'turn/start' ? Math.max(max, Number(event.data?.turn ?? -1) + 1) : max
  ), 0)

export function connectSession(req, res, { id, ctx }) {
  // A group chat has no opencode session of its own: its turns are read from the room
  // log and handed to the window as the same events a Session follow would carry.
  const room = ctx.rooms?.roomOf(id)
  if (room !== undefined) {
    connectRoom(req, res, { id: room.id, ctx })
    return
  }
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
    let view
    try {
      view = await ctx.history.view(id)
    } catch (error) {
      if (error?.status === 404) {
        write('error', { code: 'bot/not-found', message: 'Session not found' })
        close()
        return
      }
      return
    }

    // The commit is the authoritative end of a reply: close the writing block even if
    // the execution event was missed (reconnect, event gap, a server that ended quietly).
    if (active !== null && view.ids.has(active.attemptId)) finishStream()
    for (const event of view.events) {
      if (event.seq > lastSeq) frame({ type: 'event', event })
    }
    lastSeq = Math.max(lastSeq, -1, ...view.events.map((event) => event.seq))
    committedTurn = Math.max(committedTurn, turnsIn(view.events))
  }

  const schedule = () => {
    if (closed) return
    timer = setTimeout(async () => {
      await poll()
      schedule()
    }, IDLE_POLL_MS)
  }

  const snapshot = async () => {
    let view
    try {
      // Opening a chat reads its whole log once; polling below stays on the newest page.
      view = await ctx.history.view(id, { full: true })
    } catch (error) {
      write('error', { code: error?.status === 404 ? 'bot/not-found' : 'bot/error', message: error?.message ?? 'Session read failed' })
      close()
      return
    }

    const events = view.events
    lastSeq = Math.max(-1, ...events.map((event) => event.seq))
    committedTurn = turnsIn(events)
    streamRevision = 0

    const running = view.running
    const streaming = running !== null
    const partial = streaming ? messageText(running) : ''

    frame({
      type: 'snapshot',
      header: { id },
      cursor: lastSeq,
      records: events.map((event) => ({ event })),
      hasMore: view.hasMore,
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

// The room's follow: one synthetic turn per user message, each carrying a `group_relay`
// result that names where that round's rows start. The window's existing group cell reads
// the result and polls `group-rows`; nothing in the client needs to know rooms are not
// Sessions.
function connectRoom(req, res, { id, ctx }) {
  const { rooms } = ctx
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

  const write = (type, data) => {
    if (!closed) res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)
  }
  const frame = (payload) => write('frame', payload)

  const events = () => {
    const list = []
    let seq = 0
    for (const turn of rooms.turns(id)) {
      const callId = `relay-${id}-${turn.turn}`
      list.push({ seq: seq++, type: 'turn/start', time: turn.at, data: { turn: turn.turn } })
      list.push({
        seq: seq++,
        type: 'user/message',
        time: turn.at,
        data: { role: 'user', content: [{ type: 'text', text: turn.text }], source: { kind: 'user' } },
      })
      list.push({
        seq: seq++,
        type: 'tool/call',
        time: turn.at,
        data: { turn: turn.turn, step: 0, callId, name: 'group_relay', arguments: {} },
      })
      list.push({
        seq: seq++,
        type: 'tool/result',
        time: turn.at,
        data: {
          turn: turn.turn,
          step: 0,
          callId,
          message: { source: { callId }, content: [{ type: 'text', text: JSON.stringify({ from: turn.fromSeq }) }] },
        },
      })
    }
    return list
  }

  const snapshot = () => {
    const list = events()
    lastSeq = list.at(-1)?.seq ?? -1
    frame({
      type: 'snapshot',
      header: { id },
      cursor: lastSeq,
      records: list.map((event) => ({ event })),
      hasMore: false,
      projections: null,
      assistantStream: { revision: 0 },
    })
  }

  const poll = () => {
    const list = events()
    for (const event of list) if (event.seq > lastSeq) frame({ type: 'event', event })
    lastSeq = Math.max(lastSeq, list.at(-1)?.seq ?? -1)
  }

  const schedule = () => {
    if (closed) return
    timer = setTimeout(() => { poll(); schedule() }, 1000)
  }

  const close = () => {
    if (closed) return
    closed = true
    if (timer !== null) clearTimeout(timer)
    if (keep !== null) clearInterval(keep)
    res.end()
  }

  req.on('close', close)
  res.on('error', close)

  snapshot()
  keep = setInterval(() => { if (!closed) res.write(': keepalive\n\n') }, 25_000)
  schedule()
}
