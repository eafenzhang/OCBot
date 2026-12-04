// opencode's messages are a flat content array; DS Bot's transcript wants one row per
// text block. Tool cards, reasoning and diffs are deliberately dropped for the first
// vertical slice: a wrong card is worse than a missing one.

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

// The same history as DSH-shaped session events, which is what the follow stream carries.
// `seq` is ours and only has to be monotonic per session.
export function projectEvents(messages, startSeq = 0) {
  const events = []
  let turn = 0
  let seq = startSeq

  const push = (type, data, time) => events.push({ seq: seq++, type, time, data })

  for (const message of messages) {
    const text = textOf(message)
    if (message?.type === 'user') {
      turn += 1
      push('turn/start', { turn }, timeOf(message))
      if (text !== '') {
        push('user/message', {
          role: 'user',
          content: [{ type: 'text', text }],
          source: { kind: 'user' },
        }, timeOf(message))
      }
      continue
    }
    if (message?.type === 'assistant' && text !== '') {
      push('assistant/message', {
        turn,
        step: 0,
        message: { role: 'assistant', content: [{ type: 'text', text }] },
      }, timeOf(message))
    }
  }

  return events
}