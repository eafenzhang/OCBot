// A simple local memory store shaped like DS Bot's Memory panel contract.
//
// Each entry belongs to the team, a Bot, or a group chat. The panel reads a view and
// edits through memory-* endpoints; history records adds/removes/replaces so Undo works.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

const LIMIT = 12000

export function createMemory({ dataDir, team, log }) {
  const path = join(dataDir, 'memory.json')
  let data = read()

  function read() {
    try {
      if (!existsSync(path)) return { entries: [], history: [] }
      const parsed = JSON.parse(readFileSync(path, 'utf8'))
      return {
        entries: Array.isArray(parsed?.entries) ? parsed.entries : [],
        history: Array.isArray(parsed?.history) ? parsed.history : [],
      }
    } catch {
      return { entries: [], history: [] }
    }
  }

  function save() {
    try {
      mkdirSync(dataDir, { recursive: true })
      const tmp = path + '.' + process.pid + '.tmp'
      writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
      renameSync(tmp, path)
    } catch (error) {
      log?.('warn', 'memory save failed', { message: error?.message })
    }
  }

  const newId = (prefix) => prefix + '_' + randomBytes(6).toString('hex')
  const targetOf = (body = {}) => {
    if (typeof body.roomId === 'string' && body.roomId !== '') return { kind: 'group', id: body.roomId, storage: 'group:' + body.roomId, ownerKey: 'room:' + body.roomId }
    if (typeof body.botId === 'string' && body.botId !== '') return { kind: 'bot', id: body.botId, storage: 'bot:' + body.botId, ownerKey: 'bot:' + body.botId }
    return { kind: 'team', id: '', storage: 'team', ownerKey: 'team' }
  }

  const storageOf = (target, scope) => {
    if (scope === 'team') return 'team'
    if (scope === 'group') return target.kind === 'group' ? target.storage : 'group:' + target.id
    if (scope === 'own') return target.storage
    if (typeof scope === 'string' && /^(bot|group):/.test(scope)) return scope
    if (typeof scope === 'string' && scope.startsWith('room_')) return 'group:' + scope
    if (typeof scope === 'string' && scope.startsWith('bot_')) return 'bot:' + scope
    return target.storage
  }

  const displayScopeOf = (entry, target) => {
    if (entry.scope === 'team') return 'team'
    if (target.kind === 'group') return 'group'
    return entry.scope === target.storage ? 'own' : entry.scope.startsWith('group:') ? 'group' : 'own'
  }

  const visibleFor = (target) => {
    if (target.kind === 'group') return data.entries.filter((entry) => entry.scope === target.storage)
    if (target.kind === 'team') return data.entries.filter((entry) => entry.scope === 'team')
    return data.entries.filter((entry) => entry.scope === target.storage || entry.scope === 'team')
  }

  const dayOf = (ms) => {
    try { return new Date(ms).toISOString().slice(0, 10) } catch { return '' }
  }

  const entryView = (entry, target) => ({
    scope: displayScopeOf(entry, target),
    topic: entry.topic ?? null,
    text: entry.text,
    source: entry.source ?? 'memory panel',
    ...(entry.by === undefined ? {} : { by: entry.by }),
    ...(entry.op === 'add' ? {} : {}),
    added: dayOf(entry.addedAt ?? entry.time ?? Date.now()),
    pinned: entry.pinned === true,
    ...(entry.until === undefined ? {} : { until: entry.until }),
    ...(entry.expired === undefined ? {} : { expired: entry.expired }),
  })

  function view(body = {}) {
    const target = targetOf(body)
    const entries = visibleFor(target).map((entry) => entryView(entry, target))
    const sizes = { own: 0, team: 0, group: 0 }
    for (const entry of entries) sizes[entry.scope] = (sizes[entry.scope] ?? 0) + String(entry.text ?? '').length + 1
    const keys = { team: 'team' }
    if (target.kind === 'group') keys.group = target.storage
    else if (target.kind === 'bot') keys.own = target.storage
    const places = []
    for (const bot of team.state.bots) places.push({ kind: 'bot', key: 'bot:' + bot.id, name: bot.name })
    for (const room of team.state.rooms) places.push({ kind: 'group', key: 'group:' + room.id, name: room.name })
    places.push({ kind: 'team', key: 'team', name: 'Team' })
    const summary = entries.length === 0 ? null : {
      text: entries.map((entry) => '- ' + entry.text).join('\n'),
      at: Math.max(...visibleFor(target).map((entry) => entry.addedAt ?? Date.now())),
    }
    return {
      entries,
      sizes,
      limits: { own: LIMIT, team: LIMIT, group: LIMIT },
      keys,
      places,
      summary,
      fresh: true,
      summarizing: false,
      tidy: null,
    }
  }

  const record = (target, op, text, storageScope, extra = {}) => {
    const row = {
      id: newId('memh'),
      ownerKey: target.ownerKey,
      storageScope,
      text,
      op,
      time: new Date().toISOString(),
      by: 'user',
      restored: false,
      ...extra,
    }
    data.history.push(row)
    if (data.history.length > 2000) data.history.splice(0, data.history.length - 2000)
    return row
  }

  const findEntry = (target, body = {}) => {
    const storage = storageOf(target, body.scope)
    return data.entries.find((entry) => entry.scope === storage && entry.text === String(body.text ?? '') && (body.topic === undefined || (entry.topic ?? null) === (body.topic ?? null)))
      ?? data.entries.find((entry) => entry.scope === storage && entry.text === String(body.text ?? ''))
  }

  function add(body = {}, source = 'memory panel') {
    const target = targetOf(body)
    const text = String(body.text ?? '').trim()
    if (text === '') throw Object.assign(new Error('Nothing to remember'), { code: 'bot/invalid' })
    const storage = storageOf(target, body.scope ?? (target.kind === 'group' ? 'group' : 'own'))
    const existing = data.entries.find((entry) => entry.scope === storage && entry.text === text)
    if (existing) return view(body)
    data.entries.push({
      id: newId('mem'),
      scope: storage,
      topic: typeof body.topic === 'string' && body.topic.trim() !== '' ? body.topic.trim() : null,
      text,
      source,
      addedAt: Date.now(),
      pinned: body.pin === true || body.pinned === true,
    })
    record(target, 'add', text, storage, { scope: displayScopeOf({ scope: storage }, target) })
    save()
    return view(body)
  }

  function edit(body = {}) {
    const target = targetOf(body)
    const entry = findEntry(target, body)
    if (entry === undefined) throw Object.assign(new Error('This memory entry is no longer there'), { code: 'bot/stale' })
    const next = String(body.next ?? body.text ?? '').trim()
    if (next === '') throw Object.assign(new Error('Nothing to remember'), { code: 'bot/invalid' })
    const old = entry.text
    entry.text = next
    if (typeof body.topic === 'string') entry.topic = body.topic.trim() === '' ? null : body.topic.trim()
    record(target, 'replace', old, entry.scope, { scope: displayScopeOf(entry, target), next })
    save()
    return view(body)
  }

  function forget(body = {}) {
    const target = targetOf(body)
    const entry = findEntry(target, body)
    if (entry === undefined) return view(body)
    data.entries = data.entries.filter((item) => item !== entry)
    record(target, 'remove', entry.text, entry.scope, { scope: displayScopeOf(entry, target) })
    save()
    return view(body)
  }

  function pin(body = {}) {
    const target = targetOf(body)
    const entry = findEntry(target, body)
    if (entry !== undefined) {
      entry.pinned = body.pin === true
      save()
    }
    return view(body)
  }

  function move(body = {}) {
    const target = targetOf(body)
    const entry = findEntry(target, body)
    if (entry !== undefined) {
      const to = storageOf(target, body.to ?? 'team')
      const oldScope = entry.scope
      entry.scope = to
      if (to === 'team' && !entry.topic) entry.topic = null
      record(target, 'replace', entry.text, oldScope, { scope: displayScopeOf(entry, target), moved: to })
      save()
    }
    return view(body)
  }

  function layer(body = {}) {
    const target = targetOf(body)
    const entry = findEntry(target, body)
    if (entry !== undefined && entry.scope === 'team') {
      entry.topic = body.always === true ? null : (entry.topic ?? 'General')
      save()
    }
    return view(body)
  }

  function history(body = {}) {
    const target = targetOf(body)
    const rows = data.history
      .filter((row) => row.ownerKey === target.ownerKey || row.storageScope === 'team')
      .slice()
      .reverse()
      .map((row) => ({
        id: row.id,
        text: row.text,
        op: row.op,
        scope: row.scope === 'team' ? 'team' : (target.kind === 'group' ? 'group' : 'own'),
        time: row.time,
        by: row.by,
        restored: row.restored === true,
        storageScope: row.storageScope,
      }))
    let start = 0
    if (body.before !== undefined && body.before !== null) {
      const index = rows.findIndex((row) => row.id === String(body.before))
      start = index >= 0 ? index + 1 : 0
    }
    const page = rows.slice(start, start + 20)
    return { rows: page, more: start + page.length < rows.length ? page[page.length - 1]?.id ?? null : null }
  }

  function restore(body = {}) {
    const target = targetOf(body)
    const row = data.history.find((item) => item.id === String(body.id ?? ''))
    if (row === undefined) throw Object.assign(new Error('Nothing to undo'), { code: 'bot/stale' })
    if (row.op === 'add') {
      // Undo of an add removes the entry if it is still present.
      const match = data.entries.find((entry) => entry.text === row.text && entry.scope === (row.storageScope ?? 'team'))
      if (match !== undefined) data.entries = data.entries.filter((item) => item !== match)
    } else if (row.op === 'replace') {
      // Undo of an edit puts the old wording back where the new one still sits.
      const match = data.entries.find((entry) => entry.scope === (row.storageScope ?? target.storage) && entry.text === (row.next ?? row.text))
      if (match !== undefined) match.text = row.text
    } else if (row.op === 'remove') {
      if (!data.entries.some((entry) => entry.text === row.text && entry.scope === (row.storageScope ?? target.storage))) {
        data.entries.push({
          id: newId('mem'), scope: row.storageScope ?? target.storage, topic: null, text: row.text,
          source: 'memory panel', addedAt: Date.now(), pinned: false,
        })
      }
    }
    row.restored = true
    save()
    return view(body)
  }

  function tidyUndo(body = {}) {
    return view(body)
  }

  function ask(body = {}) {
    const target = targetOf(body)
    const text = String(body.text ?? '').trim()
    const viewNow = view(body)
    if (text === '') return { reply: 'Ask me what you want remembered.', changes: [], view: viewNow }
    const saveMatch = /^(记住|记下|remember(?: that| to)?|save|add)\s*[:：,，]?\s*(.+)$/i.exec(text)
    if (saveMatch !== null) {
      const content = saveMatch[2].trim()
      if (content !== '') {
        const next = add({ ...body, text: content, source: undefined }, 'memory panel')
        return { reply: 'Saved: ' + content, changes: [{ ok: true, op: 'add', text: content, scope: target.kind === 'group' ? 'group' : 'own' }], view: next }
      }
    }
    const lower = text.toLowerCase()
    const matches = viewNow.entries.filter((entry) => entry.text.toLowerCase().includes(lower) || lower.split(/\s+/).filter((word) => word.length > 2).some((word) => entry.text.toLowerCase().includes(word)))
    if (matches.length === 0) return { reply: 'I do not have anything about that in memory yet. Prefix with 记住 or remember to save it.', changes: [], view: viewNow }
    return { reply: matches.map((entry) => '- ' + entry.text).join('\n'), changes: [], view: viewNow }
  }

  return { view, add, edit, forget, pin, move, layer, history, restore, tidyUndo, ask }
}
