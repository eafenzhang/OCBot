// Side chats: short asides on a Bot's private chat, kept out of the main Session.
//
// Each question answers from the current conversation snapshot in a throwaway opencode
// session that is deleted afterwards. The chat list lives in <data>/side.json and is
// carried to the window as state.sideChats; answers finish in the background and wake
// open windows with a live feed frame.

import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { messageText } from './project.mjs'

const ANSWER_TIMEOUT_MS = 120_000
const POLL_MS = 700
const SNAPSHOT_MESSAGES = 40
const SNAPSHOT_CHARS = 14_000

const fail = (message, code = 'bot/invalid') => Object.assign(new Error(message), { code })

const textOf = (value) => {
  const text = String(value ?? '').trim()
  return text.slice(0, SNAPSHOT_CHARS)
}

export function createSide({ dataDir, team, opencode, log, feed }) {
  const dir = join(dataDir, 'side')
  const path = join(dataDir, 'side.json')
  let data = read()
  const flights = new Map() // entryId -> { aborted, sideSessionId }
  let writing = false

  function read() {
    try {
      if (!existsSync(path)) return {}
      const parsed = JSON.parse(readFileSync(path, 'utf8'))
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
      const out = {}
      const now = Date.now()
      for (const [botId, list] of Object.entries(parsed)) {
        if (!Array.isArray(list)) continue
        out[botId] = list
          .filter((chat) => chat !== null && typeof chat === 'object' && Array.isArray(chat.entries))
          .map((chat) => ({
            ...chat,
            entries: chat.entries.map((entry) => (
              entry?.status === 'answering'
                ? { ...entry, status: 'failed', answer: entry.answer ?? '', error: 'The engine restarted before this answer finished.', finishedAt: now }
                : entry
            )),
          }))
      }
      return out
    } catch {
      return {}
    }
  }

  function save() {
    if (writing) return
    writing = true
    try {
      mkdirSync(dir, { recursive: true })
      const tmp = path + '.' + process.pid + '.tmp'
      writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
      renameSync(tmp, path)
    } catch (error) {
      log('warn', 'side chat save failed', { message: error?.message })
    } finally {
      writing = false
    }
  }

  function notify() {
    // sideChats is a live roster field; a live frame makes open windows pull it.
    if (typeof feed?.emit === 'function') feed.emit('live', { key: 'side-' + Date.now() })
  }

  function chatsOf(botId) {
    if (!Array.isArray(data[botId])) data[botId] = []
    return data[botId]
  }

  function locate(sessionId) {
    const key = typeof sessionId === 'string' ? sessionId : ''
    const room = team.state.rooms.find((entry) => entry.id === key || entry.sessionId === key)
    if (room !== undefined) throw fail("Side chat is only available in a Bot's private chat.")
    const bot = team.state.bots.find((entry) => (
      entry.sessionId === key || entry.id === key || (Array.isArray(entry.parts) && entry.parts.includes(key))
    ))
    if (bot === undefined) throw fail('Unknown Bot', 'bot/not-found')
    return bot
  }

  function findChat(chatId) {
    for (const [botId, list] of Object.entries(data)) {
      const chat = (Array.isArray(list) ? list : []).find((entry) => entry?.id === chatId)
      if (chat !== undefined) return { botId, chat }
    }
    return undefined
  }

  const newChat = (botId) => {
    const now = Date.now()
    const chat = { id: randomUUID(), botId, createdAt: now, updatedAt: now, entries: [] }
    chatsOf(botId).push(chat)
    return chat
  }

  async function snapshotText(sessionId) {
    const page = await opencode.listMessages(sessionId, '?limit=' + SNAPSHOT_MESSAGES + '&order=desc').catch(() => undefined)
    const messages = Array.isArray(page?.data) ? page.data.slice().reverse() : []
    const lines = []
    for (const message of messages) {
      const text = message?.type === 'user'
        ? String(message.text ?? '').trim()
        : message?.type === 'assistant'
          ? String(messageText(message) ?? '').trim()
          : ''
      if (text === '') continue
      const cleaned = text.slice(0, 4000)
      lines.push((message.type === 'user' ? 'User: ' : 'Assistant: ') + cleaned)
    }
    return textOf(lines.slice(-24).join('\n\n'))
  }

  function promptFor(snapshot, chat, entry) {
    const pairs = (chat.entries ?? [])
      .filter((other) => other !== entry && other?.status === 'done' && typeof other.answer === 'string' && other.answer !== '')
      .slice(-6)
      .flatMap((other) => ['Question: ' + other.question, 'Answer: ' + other.answer])
      .join('\n\n')
    return [
      'Answer a side question about the conversation below. Do not call tools, run commands, edit files, or claim to have done anything.',
      'Use only the conversation snapshot and earlier side-chat answers. If the snapshot does not contain the answer, say so plainly.',
      'Answer directly and concisely in the language of the question.',
      '',
      'Conversation snapshot:',
      snapshot === '' ? '(no conversation yet)' : snapshot,
      ...(pairs === '' ? [] : ['', 'Earlier side chat:', pairs]),
      '',
      'Question: ' + entry.question,
    ].join('\n')
  }

  function settle(chat, entry, patch) {
    if (entry.status !== 'answering') return false
    Object.assign(entry, patch, { finishedAt: Date.now() })
    chat.updatedAt = entry.finishedAt
    save()
    notify()
    return true
  }

  async function answer(chat, entry) {
    const flight = flights.get(entry.id)
    if (flight === undefined) return
    let sideSessionId
    try {
      const bot = team.bot(chat.botId)
      if (bot === undefined) throw fail('Unknown Bot', 'bot/not-found')
      const snapshot = await snapshotText(bot.sessionId)
      if (flight.aborted || entry.status !== 'answering') return
      const created = await opencode.createSession({ location: { directory: bot.workspace || team.workspace() } })
      sideSessionId = created?.id
      flight.sideSessionId = sideSessionId
      if (typeof sideSessionId !== 'string' || sideSessionId === '') throw new Error('opencode created no side session')
      if (flight.aborted) {
        await opencode.deleteSession(sideSessionId).catch(() => {})
        return
      }
      let promptError = null
      const promptRun = Promise.resolve()
        .then(() => opencode.prompt(sideSessionId, { text: promptFor(snapshot, chat, entry) }))
        .catch((error) => { promptError = error })
      const deadline = Date.now() + ANSWER_TIMEOUT_MS
      let answerText = ''
      while (Date.now() < deadline) {
        if (flight.aborted) return
        const page = await opencode.listMessages(sideSessionId, '?limit=8&order=desc').catch(() => undefined)
        const messages = Array.isArray(page?.data) ? page.data : []
        const done = messages.find((message) => message?.type === 'assistant' && message?.time?.completed)
        if (done !== undefined) {
          answerText = String(messageText(done) ?? '').trim()
          if (answerText !== '') break
        }
        if (promptError !== null) throw promptError
        await promptRun
        await new Promise((resolve) => setTimeout(resolve, POLL_MS))
      }
      if (flight.aborted || entry.status !== 'answering') return
      if (answerText === '') throw new Error('The side question did not get an answer in time')
      settle(chat, entry, { status: 'done', answer: answerText })
    } catch (error) {
      if (flight.aborted || entry.status !== 'answering') return
      log('warn', 'side question failed', { chatId: chat.id, message: error?.message })
      settle(chat, entry, { status: 'failed', answer: '', error: error?.message ?? String(error) })
    } finally {
      if (sideSessionId !== undefined && sideSessionId !== '') {
        void opencode.deleteSession(sideSessionId).catch(() => {})
      }
      flights.delete(entry.id)
    }
  }

  return {
    view() {
      const out = {}
      for (const bot of team.state.bots) {
        const list = data[bot.id]
        if (Array.isArray(list) && list.length > 0) {
          out[bot.id] = [...list].sort((a, b) => (a?.createdAt ?? 0) - (b?.createdAt ?? 0))
        }
      }
      return out
    },

    newChat(body = {}) {
      const bot = locate(body.sessionId)
      const chat = newChat(bot.id)
      chat.updatedAt = Date.now()
      save()
      notify()
      return { chatId: chat.id }
    },

    ask(body = {}) {
      const bot = locate(body.sessionId)
      const question = String(body.text ?? '').trim()
      if (question === '') throw fail('Write a question.')
      const list = chatsOf(bot.id)
      let chat
      if (typeof body.chatId === 'string' && body.chatId !== '') {
        chat = list.find((item) => item.id === body.chatId)
        if (chat === undefined) throw fail('This side chat is no longer here.', 'bot/stale')
        if (chat.entries.some((entry) => entry?.status === 'answering')) throw fail('Wait for the answer, or cancel it.')
      } else if (body.recent === true) {
        chat = [...list]
          .filter((item) => item.entries?.at(-1)?.status !== 'answering')
          .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0]
      }
      if (chat === undefined) chat = newChat(bot.id)
      const entry = { id: randomUUID(), question, answer: '', status: 'answering', createdAt: Date.now() }
      chat.entries.push(entry)
      chat.updatedAt = entry.createdAt
      save()
      notify()
      flights.set(entry.id, { aborted: false, sideSessionId: undefined })
      void answer(chat, entry)
      return { chatId: chat.id, entryId: entry.id }
    },

    async cancel(body = {}) {
      const found = findChat(body.chatId)
      if (found === undefined) throw fail('This side chat is no longer here.', 'bot/stale')
      const entry = found.chat.entries.find((item) => item?.id === body.entryId)
      if (entry === undefined) throw fail('This side question is no longer here.', 'bot/stale')
      if (entry.status !== 'answering') return { answering: false }
      entry.status = 'cancelled'
      entry.finishedAt = Date.now()
      found.chat.updatedAt = entry.finishedAt
      const flight = flights.get(entry.id)
      if (flight !== undefined) {
        flight.aborted = true
        if (typeof flight.sideSessionId === 'string') {
          await opencode.interrupt(flight.sideSessionId).catch(() => {})
        }
      }
      save()
      notify()
      return { answering: true }
    },

    async close(body = {}) {
      const found = findChat(body.chatId)
      if (found === undefined) return true
      for (const entry of found.chat.entries) {
        if (entry?.status === 'answering') {
          entry.status = 'cancelled'
          entry.finishedAt = Date.now()
          const flight = flights.get(entry.id)
          if (flight !== undefined) {
            flight.aborted = true
            if (typeof flight.sideSessionId === 'string') {
              await opencode.interrupt(flight.sideSessionId).catch(() => {})
            }
          }
        }
      }
      data[found.botId] = (data[found.botId] ?? []).filter((chat) => chat.id !== body.chatId)
      if (data[found.botId].length === 0) delete data[found.botId]
      save()
      notify()
      return true
    },
  }
}
