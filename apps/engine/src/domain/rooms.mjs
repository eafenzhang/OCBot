// Group chats: one append-only log per room, plus the turn that decides who speaks.
//
// A member keeps its own opencode session, so a group never shares a session with a
// private chat. The group's own rows live here, not in opencode: a session there would
// run the model on every line and would show other members' text to whoever read it.
//
// P1 implements the `everyone` mode from docs/group-chat.md: the admin answers first,
// then the other members in join order, one after another, each seeing the replies that
// came before it in the same turn. `admin` mode with @mentions is P2.

import { randomBytes } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { messageText } from './project.mjs'

const MAX_MEMBERS = 12
const MAX_CONTEXT_ROWS = 20
const MEMBER_TIMEOUT_MS = 120_000
const TURN_TIMEOUT_MS = 10 * 60_000

const textOf = (value) => String(value ?? '').trim()

export function createRooms({ team, opencode, log, dataDir, feed }) {
  const dir = join(dataDir, 'rooms')
  const logs = new Map() // roomId -> records
  const running = new Map() // roomId -> { turn, stopped, speaking: Set }
  let nextSeq = 1

  const pathOf = (roomId) => join(dir, roomId + '.jsonl')

  function records(roomId) {
    let list = logs.get(roomId)
    if (list !== undefined) return list
    list = []
    try {
      const raw = readFileSync(pathOf(roomId), 'utf8')
      for (const line of raw.split('\n')) {
        if (line.trim() === '') continue
        try { list.push(JSON.parse(line)) } catch { /* a torn line at the tail is dropped */ }
      }
    } catch { /* first use */ }
    logs.set(roomId, list)
    return list
  }

  function append(roomId, record, { silent = false } = {}) {
    const list = records(roomId)
    const entry = { seq: nextSeq++, at: Date.now(), ...record }
    list.push(entry)
    try {
      mkdirSync(dir, { recursive: true })
      appendFileSync(pathOf(roomId), JSON.stringify(entry) + '\n')
    } catch (error) {
      log('warn', 'room log write failed', { roomId, message: error?.message })
    }
    // The group transcript reloads on a `room` feed event, not on a roster change.
    // A silent write skips that: the user's own line is written before the window has
    // added its optimistic row, so announcing it early would match nothing and leave
    // that row stuck as "sending".
    if (!silent) feed.emit('room', { roomId, seq: entry.seq })
    return entry
  }

  const roomOf = (id) => {
    const key = String(id ?? '')
    return team.state.rooms.find((room) => room.id === key || room.sessionId === key)
  }

  const membersOf = (room) => [room.admin, ...room.members.filter((id) => id !== room.admin)].filter((id) => team.bot(id) !== undefined)

  function contextOf(room, turn) {
    const rows = records(room.id)
      .filter((row) => row.kind === undefined)
      .slice(-MAX_CONTEXT_ROWS)
      .map((row) => {
        const who = row.botId === undefined ? '用户' : (team.bot(row.botId)?.name ?? row.name ?? 'Bot')
        return `[${row.seq}] ${who}：${row.text}`
      })
    return rows.join('\n')
  }

  // Prompts a member and waits for its committed assistant message. opencode accepts the
  // prompt before the model finishes, so the reply is read back from the message log.
  async function answer(bot, room, turn, text) {
    const prompt = [
      `你在群聊「${room.name}」里。成员：${membersOf(room).map((id) => team.bot(id)?.name ?? id).join('、')}。`,
      contextOf(room, turn) === '' ? '' : `最近的群消息：\n${contextOf(room, turn)}`,
      `本轮用户消息：${text}`,
      room.mode === 'admin' && bot.id === room.admin
        ? `你是 ${bot.name}（群管理员）。只回一条。用户要求你点名某个成员时，必须在回复里写出 @那个成员的名字；没要求就不要点名。`
        : `你是 ${bot.name}。只回一条，直接给结论或行动，不要重复别人说过的话。`,
    ].filter(Boolean).join('\n')

    const before = await opencode.listMessages(bot.sessionId, '?limit=4&order=desc').catch(() => undefined)
    const known = new Set((before?.data ?? []).map((message) => message.id))
    await opencode.prompt(bot.sessionId, { text: prompt })

    const deadline = Date.now() + MEMBER_TIMEOUT_MS
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 800))
      const page = await opencode.listMessages(bot.sessionId, '?limit=8&order=desc').catch(() => undefined)
      for (const message of page?.data ?? []) {
        if (known.has(message.id)) continue
        if (message.type !== 'assistant' || !message.time?.completed) continue
        return textOf(messageText(message))
      }
    }
    throw Object.assign(new Error(bot.name + ' did not answer in time'), { code: 'room/timeout' })
  }

  // Names are matched as plain text after an @; longest first so "Main Bot" wins over
  // "Main" when both are members.
  function mentioned(room, reply, spoken) {
    const candidates = room.members
      .filter((id) => !spoken.has(id))
      .map((id) => ({ id, name: team.bot(id)?.name ?? '' }))
      .filter((entry) => entry.name !== '')
      .sort((a, b) => b.name.length - a.name.length)
    const found = []
    for (const entry of candidates) {
      const escaped = entry.name.replace(/[.*+?^${}()|[\]\\]/g, (ch) => '\\' + ch)
      if (new RegExp('@' + escaped, 'i').test(reply) && !found.includes(entry.id)) found.push(entry.id)
    }
    return found
  }  async function runTurn(room, text) {
    const state = { turn: (records(room.id).filter((row) => row.kind === undefined && row.botId === undefined).length + 1), stopped: false, speaking: new Set() }
    running.set(room.id, state)
    append(room.id, { turn: state.turn, text, ...({}) }, { silent: true })
    setTimeout(() => { if (!state.stopped) feed.emit('room', { roomId: room.id }) }, 600)
    const deadline = Date.now() + TURN_TIMEOUT_MS
    const speak = async (bot) => {
      state.speaking.add(bot.id)
      feed.emit('room', { roomId: room.id })
      try {
        const reply = await answer(bot, room, state.turn, text)
        append(room.id, { turn: state.turn, botId: bot.id, name: bot.name, color: bot.color, text: reply })
        return reply
      } catch (error) {
        append(room.id, { turn: state.turn, kind: 'failed', botId: bot.id, name: bot.name, text: error?.message ?? 'failed' })
        return ''
      } finally {
        state.speaking.delete(bot.id)
      }
    }

    try {
      // A member the user addresses answers directly, whatever the mode says.
      const addressed = mentioned(room, text, new Set())
      if (addressed.length > 0) {
        for (const id of addressed) {
          if (state.stopped || Date.now() > deadline) break
          const bot = team.bot(id)
          if (bot !== undefined) await speak(bot)
        }
        return
      }

      if (room.mode === 'admin') {
        // The admin answers; whoever it @mentions answers next, up to a small budget so a
        // turn cannot fan out without bound.
        const admin = team.bot(room.admin) ?? team.bot(membersOf(room)[0])
        if (admin === undefined) return
        let calls = 0
        const spoken = new Set()
        let queue = [{ bot: admin, depth: 0 }]
        while (queue.length > 0 && !state.stopped && Date.now() < deadline && calls < 7) {
          const next = queue.shift()
          if (spoken.has(next.bot.id)) continue
          spoken.add(next.bot.id)
          calls += 1
          const reply = await speak(next.bot)
          if (reply === '' || next.depth >= 2) continue
          if (next.depth === 0) {
            queue = queue.concat(mentioned(room, reply, spoken).map((id) => ({ bot: team.bot(id), depth: 1 })))
          }
        }
        return
      }

      for (const botId of membersOf(room)) {
        if (state.stopped || Date.now() > deadline) break
        const bot = team.bot(botId)
        if (bot === undefined) continue
        await speak(bot)
      }
    } finally {
      running.delete(room.id)
      feed.emit('room', { roomId: room.id })
    }
  }

  return {
    roomOf,
    records,

    async create({ members = [], name = '', mode = 'everyone', admin = undefined } = {}) {
      const ids = [...new Set(members.map(String))].filter((id) => team.bot(id) !== undefined)
      if (ids.length < 2) throw Object.assign(new Error('A group chat needs at least two Bots'), { code: 'bot/invalid' })
      if (ids.length > MAX_MEMBERS) throw Object.assign(new Error('A group chat holds at most ' + MAX_MEMBERS + ' Bots'), { code: 'bot/invalid' })
      const adminId = admin !== undefined && ids.includes(String(admin)) ? String(admin) : (team.state.mainBotId && ids.includes(team.state.mainBotId) ? team.state.mainBotId : ids[0])
      const id = 'room_' + randomBytes(4).toString('hex')
      const room = {
        id,
        sessionId: id,
        name: textOf(name) || ids.map((botId) => team.bot(botId)?.name ?? botId).join('、'),
        admin: adminId,
        members: ids,
        mode: mode === 'admin' ? 'admin' : 'everyone',
        notice: '',
        createdAt: Date.now(),
        todos: [],
        ...(avatar !== null && typeof avatar === 'object' && !Array.isArray(avatar) ? { avatar } : {}),
        ...(typeof sectionId === 'string' && sectionId !== '' && Array.isArray(team.state.sections) && team.state.sections.some((section) => section.id === sectionId) ? { sectionId } : {}),
      }
      team.state.rooms.push(room)
      team.save()
      log('info', 'created room', { roomId: id, members: ids.length })
      return room
    },

    update(id, patch = {}) {
      const room = roomOf(id)
      if (room === undefined) return undefined
      if (typeof patch.name === 'string' && textOf(patch.name) !== '') room.name = textOf(patch.name)
      if (typeof patch.notice === 'string') room.notice = patch.notice
      if (patch.mode === 'everyone' || patch.mode === 'admin') room.mode = patch.mode
      if (Array.isArray(patch.members)) {
        const ids = [...new Set(patch.members.map(String))].filter((botId) => team.bot(botId) !== undefined)
        if (ids.length >= 2 && ids.length <= MAX_MEMBERS) {
          room.members = ids
          if (!ids.includes(room.admin)) room.admin = ids[0]
        }
      }
      if (typeof patch.admin === 'string' && room.members.includes(patch.admin)) room.admin = patch.admin
      if (patch.avatar === null) delete room.avatar
      else if (patch.avatar !== null && typeof patch.avatar === 'object' && !Array.isArray(patch.avatar)) room.avatar = patch.avatar
      if (patch.sectionId === null || patch.sectionId === '') delete room.sectionId
      else if (typeof patch.sectionId === 'string' && Array.isArray(team.state.sections) && team.state.sections.some((section) => section.id === patch.sectionId)) room.sectionId = patch.sectionId
      team.save()
      return room
    },

    remove(id) {
      const room = roomOf(id)
      if (room === undefined) return false
      team.state.rooms = team.state.rooms.filter((entry) => entry.id !== room.id)
      team.save()
      logs.delete(room.id)
      return true
    },

    start(roomId, text) {
      const room = roomOf(roomId)
      if (room === undefined) return undefined
      if (running.has(room.id)) return { roomId: room.id, queued: false, busy: true }
      void runTurn(room, text).catch((error) => log('error', 'room turn failed', { roomId: room.id, message: error?.message }))
      return { roomId: room.id, busy: false }
    },

    stop(roomId, botId) {
      const room = roomOf(roomId)
      if (room === undefined) return false
      const state = running.get(room.id)
      if (state === undefined) return false
      if (botId === undefined) {
        state.stopped = true
        state.speaking.clear()
        return true
      }
      state.speaking.delete(String(botId))
      return true
    },

    // One entry per user message: the range of that turn's rows, and whether it is
    // still producing replies.
    turns(roomId) {
      const room = roomOf(roomId)
      if (room === undefined) return []
      const all = records(room.id)
      const state = running.get(room.id)
      const turns = []
      for (const row of all) {
        if (row.kind !== undefined || row.botId !== undefined) continue
        const last = [...all].reverse().find((entry) => entry.turn === row.turn)
        turns.push({
          turn: row.turn,
          text: row.text,
          at: row.at,
          fromSeq: row.seq,
          toSeq: last?.seq ?? row.seq,
          running: state !== undefined && state.turn === row.turn,
        })
      }
      return turns
    },

    // The group's shared to-do list. Bots add items through the same endpoint the
    // settings page uses.
    todo(roomId, { id, text, done, action } = {}) {
      const room = roomOf(roomId)
      if (room === undefined) return undefined
      if (!Array.isArray(room.todos)) room.todos = []
      if (action === 'clear') {
        room.todos = room.todos.filter((item) => !item.done)
      } else if (action === 'remove' && typeof id === 'string') {
        room.todos = room.todos.filter((item) => item.id !== id)
      } else if (typeof id === 'string') {
        const item = room.todos.find((entry) => entry.id === id)
        if (item !== undefined && typeof done === 'boolean') item.done = done
      } else if (typeof text === 'string' && text.trim() !== '') {
        room.todos.push({
          id: 'todo_' + randomBytes(3).toString('hex'),
          text: text.trim().slice(0, 200),
          done: false,
          at: Date.now(),
        })
      }
      team.save()
      return room
    },

    // Full-text search over the room's lines, newest first, each hit with its neighbours.
    search(roomId, { query = '', before = undefined, offset = 0, limit = 20 } = {}) {
      const room = roomOf(roomId)
      if (room === undefined) return { results: [], hasMore: false }
      const needle = String(query ?? '').trim().toLowerCase()
      if (needle === '') return { results: [], hasMore: false }
      const list = records(room.id)
      const line = (row) => row === undefined ? undefined : {
        seq: row.seq,
        text: row.text,
        time: row.at,
        ...(row.botId === undefined ? {} : { botId: row.botId, name: team.bot(row.botId)?.name ?? row.name }),
      }
      const hits = []
      for (let index = 0; index < list.length; index += 1) {
        const row = list[index]
        if (row.kind !== undefined) continue
        if (!String(row.text ?? '').toLowerCase().includes(needle)) continue
        hits.push({
          ...line(row),
          before: line(list[index - 1]),
          after: line(list[index + 1]),
        })
      }
      hits.reverse()
      const start = Number.isInteger(before)
        ? Math.max(0, hits.findIndex((hit) => hit.seq < before))
        : Math.max(0, Number.isInteger(offset) ? offset : 0)
      const page = hits.slice(start, start + limit)
      return { results: page, hasMore: start + limit < hits.length }
    },

    rows(roomId, { from = 0, to = undefined } = {}) {
      const room = roomOf(roomId)
      if (room === undefined) return { rows: [], open: false, speaking: [] }
      const list = records(room.id).filter((row) => row.seq >= from && (to === undefined || row.seq <= to))
      const state = running.get(room.id)
      const turnOfFrom = list[0]?.turn
      const live = state !== undefined && (turnOfFrom === undefined || state.turn === turnOfFrom)
      const rows = list.map((row) => {
        // The transcript maps `kind: 'bot'` to a member post; without it a reply has no
        // row at all.
        if (row.kind === undefined) {
          if (row.botId === undefined) return { id: row.seq, kind: 'user', text: row.text, time: row.at, roomSeq: row.seq }
          const bot = team.bot(row.botId)
          return {
            id: row.seq,
            kind: 'bot',
            botId: row.botId,
            name: bot?.name ?? row.name,
            color: bot?.color,
            text: row.text,
            time: row.at,
            roomSeq: row.seq,
          }
        }
        return { id: row.seq, kind: 'event', event: row.kind, botId: row.botId, name: row.name, text: row.text, time: row.at, roomSeq: row.seq }
      })
      return {
        rows,
        // A range with no end is the running turn; once it settles the cell stops polling.
        open: to === undefined && live,
        active: live,
        speaking: live ? [...state.speaking] : [],
      }
    },
  }
}