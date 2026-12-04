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

// The same history as DSH-shaped session events, which is what the follow stream carries.
// `seq` is ours and only has to be monotonic per session.
export function projectEvents(messages, startSeq = 0) {
  const events = []
  let turn = 0
  let seq = startSeq

  const push = (type, data, time) => events.push({ seq: seq++, type, time, data })

  for (const message of messages) {
    const time = timeOf(message)
    if (message?.type === 'user') {
      turn += 1
      const text = textOf(message)
      push('turn/start', { turn }, time)
      if (text !== '') {
        push('user/message', {
          role: 'user',
          content: [{ type: 'text', text }],
          source: { kind: 'user' },
        }, time)
      }
      continue
    }
    if (message?.type !== 'assistant') continue

    const content = Array.isArray(message.content) ? message.content : []
    for (const block of content) {
      if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') {
        push('assistant/message', {
          turn,
          step: 0,
          message: { role: 'assistant', content: [{ type: 'text', text: block.text }] },
        }, time)
        continue
      }

      if (block?.type !== 'tool') continue
      const callId = typeof block.id === 'string' && block.id !== '' ? block.id : `tool-${seq}`
      const name = typeof block.name === 'string' ? block.name : 'tool'
      // A question tool's own card is the form card; showing the tool call too would
      // duplicate it (and it often settles as an error after the form is answered).
      if (name === 'question' || name === 'ask_user') continue
      const state = block.state ?? {}
      push('tool/call', {
        turn,
        step: 0,
        callId,
        name,
        arguments: state.input ?? {},
      }, time)

      if (state.status === 'completed' || state.status === 'error') {
        const result = toolResultContent(state)
        push('tool/result', {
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