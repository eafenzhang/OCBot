// opencode's messages are a flat content array; DS Bot's transcript wants one row per
// text block and one tool card per tool call. Reasoning and diffs are still dropped:
// a wrong card is worse than a missing one.

const timeOf = (message) => Number(message?.time?.created) || Date.now()

const texts = (content) => (Array.isArray(content) ? content : [])
  .filter((block) => block?.type === 'text' && typeof block.text === 'string')
  .map((block) => block.text)
  .join('')
  .trim()

// Two shapes share the log: a user message carries `text` directly, an assistant
// message carries a `content` array of typed blocks.
const textOf = (message) => {
  if (message?.type === 'user' && typeof message.text === 'string') return message.text.trim()
  return texts(message?.content)
}

export const messageText = textOf

export function projectMessages(messages) {
  const items = []
  let turn = 0
  let seq = 0

  for (const message of messages) {
    const text = textOf(message)
    if (message?.type === 'user') {
      turn += 1
      if (text !== '') items.push({ kind: 'user', text, time: timeOf(message), turn, seq: seq++ })
      continue
    }
    if (message?.type === 'assistant' && text !== '') {
      items.push({ kind: 'bot', text, time: timeOf(message), turn, step: 0, seq: seq++ })
    }
  }

  return items
}

const toolResultContent = (state) => {
  if (Array.isArray(state?.content) && state.content.length > 0) return state.content
  if (typeof state?.output === 'string' && state.output !== '') return [{ type: 'text', text: state.output }]
  return []
}

// A user message's files, as DS Bot's transcript expects them: an attachment with a name,
// a size, and — for a small image — a data URL so the bubble shows a thumbnail without a
// second round trip. Larger images keep the name only; the message itself still reaches
// the model, because the bytes were already read by opencode when the prompt was sent.
const PREVIEW_LIMIT = 2 * 1024 * 1024

function attachmentBlock(messageId, index, file) {
  if (file === null || typeof file !== 'object') return undefined
  const data = typeof file.data === 'string' ? file.data : ''
  const mime = typeof file.mime === 'string' && file.mime !== '' ? file.mime : 'application/octet-stream'
  const bytes = data === '' ? undefined : Math.floor((data.length * 3) / 4)
  const isImage = mime.startsWith('image/')
  const preview = isImage && data !== '' && bytes !== undefined && bytes <= PREVIEW_LIMIT
    ? `data:${mime};base64,${data}`
    : undefined
  return {
    type: isImage ? 'image' : 'file',
    attachment: {
      attachmentId: `${messageId}:${index}`,
      name: typeof file.name === 'string' && file.name !== '' ? file.name : (isImage ? 'image' : 'file'),
      mediaType: mime,
      ...(bytes === undefined ? {} : { bytes }),
      ...(preview === undefined ? {} : { previewUrl: preview }),
    },
  }
}

// The same history as DSH-shaped session events, which is what the follow stream carries.
// `seq` is ours and only has to be monotonic per session.
//
// A caller that reads a sliding window (the newest N messages) must keep the numbers it
// already handed out: otherwise a window that moved by one renumbers everything, the UI
// sees no new seq and stops updating. `numbering` supplies that memory — see
// domain/history.mjs.
export function projectEvents(messages, startSeq = 0, numbering) {
  const events = []
  let turn = 0
  let seq = startSeq

  const push = (key, type, data, time) =>
    events.push({ seq: numbering ? numbering.seq(key) : seq++, type, time, data })

  for (const message of messages) {
    const time = timeOf(message)
    if (message?.type === 'user') {
      turn = numbering ? numbering.turn(message, turn + 1) : turn + 1
      const text = textOf(message)
      push(`${message.id}:turn`, 'turn/start', { turn }, time)
      const content = []
      if (text !== '') content.push({ type: 'text', text })
      for (const [index, file] of (Array.isArray(message.files) ? message.files : []).entries()) {
        const block = attachmentBlock(message.id, index, file)
        if (block !== undefined) content.push(block)
      }
      if (content.length > 0) {
        push(`${message.id}:text`, 'user/message', {
          role: 'user',
          content,
          source: { kind: 'user' },
        }, time)
      }
      continue
    }
    if (message?.type !== 'assistant') continue

    turn = numbering ? numbering.turn(message, turn) : turn
    const content = Array.isArray(message.content) ? message.content : []
    for (const [index, block] of content.entries()) {
      const at = `${message.id}:${index}`
      if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') {
        push(at, 'assistant/message', {
          turn,
          step: 0,
          message: { role: 'assistant', content: [{ type: 'text', text: block.text }] },
        }, time)
        continue
      }

      if (block?.type !== 'tool') continue
      const callId = typeof block.id === 'string' && block.id !== '' ? block.id : `tool-${at}`
      const name = typeof block.name === 'string' ? block.name : 'tool'
      // A question tool's own card is the form card; showing the tool call too would
      // duplicate it (and it often settles as an error after the form is answered).
      if (name === 'question' || name === 'ask_user') continue
      const state = block.state ?? {}
      push(`${at}:call`, 'tool/call', {
        turn,
        step: 0,
        callId,
        name,
        arguments: state.input ?? {},
      }, time)

      if (state.status === 'completed' || state.status === 'error') {
        const result = toolResultContent(state)
        push(`${at}:result`, 'tool/result', {
          turn,
          step: 0,
          callId,
          message: {
            source: { callId },
            content: result,
            isError: state.status === 'error',
          },
          ...(typeof state.error === 'string' && state.error !== '' ? { error: state.error } : {}),
        }, time)
      }
    }
  }

  return events
}