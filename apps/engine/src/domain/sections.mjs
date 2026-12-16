// Sidebar sections: names, order, collapse state and which Bots or group chats sit
// inside. Saved with the team so they survive restarts; the window reads them from
// state.sections and each entry's optional sectionId.

import { randomBytes } from 'node:crypto'

const COLORS = ['blue', 'orange', 'green', 'violet', 'rose']
const MAX_NAME = 60

const cleanName = (value, fallback = 'New section') => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME)
  return text === '' ? fallback : text
}

const fail = (message) => Object.assign(new Error(message), { code: 'bot/invalid' })

export function createSections({ team }) {
  const list = () => {
    if (!Array.isArray(team.state.sections)) team.state.sections = []
    return team.state.sections
  }

  const entries = () => [...team.state.bots, ...team.state.rooms]
  const entryOf = (id) => {
    if (id === team.state.mainBotId) return undefined
    return team.bot(id) ?? team.state.rooms.find((room) => room.id === id)
  }
  const freshName = () => {
    const taken = new Set(list().map((section) => section.name.toLowerCase()))
    if (!taken.has('new section')) return 'New section'
    let index = 2
    while (taken.has('new section ' + index)) index += 1
    return 'New section ' + index
  }
  const cleanUnique = (name, exceptId) => {
    const taken = new Set(list().filter((section) => section.id !== exceptId).map((section) => section.name.toLowerCase()))
    const stem = cleanName(name)
    if (!taken.has(stem.toLowerCase())) return stem
    let index = 2
    while (taken.has((stem + ' ' + index).toLowerCase())) index += 1
    return stem + ' ' + index
  }

  const moveEntry = (entry, nextSection) => {
    if (nextSection === null) delete entry.sectionId
    else entry.sectionId = nextSection
  }

  return {
    save(options = {}) {
      const { id, name, collapsed, color, items, add, remove } = options
      if (color !== undefined && color !== null && color !== '' && !COLORS.includes(color)) throw fail('Unknown section color')
      const all = list()
      let section
      if (id !== undefined && id !== null && id !== '') {
        section = all.find((entry) => entry.id === id)
        if (section === undefined) throw fail('Unknown section')
        if (name !== undefined) section.name = cleanUnique(name, section.id)
        if (typeof collapsed === 'boolean') {
          if (collapsed) section.collapsed = true
          else delete section.collapsed
        }
        if (color !== undefined) {
          if (color === null || color === '') delete section.color
          else section.color = color
        }
      } else {
        const clean = name !== undefined && String(name).trim() !== '' ? cleanUnique(name) : freshName()
        section = {
          id: 'sec-' + randomBytes(4).toString('hex'),
          name: clean,
          ...(collapsed === true ? { collapsed: true } : {}),
          ...(COLORS.includes(color) ? { color } : {}),
        }
        all.push(section)
      }
      if (Array.isArray(items)) {
        const keep = new Set(items.map(String))
        for (const entry of entries()) {
          if (entry.sectionId === section.id && (!keep.has(entry.id) || entry.id === team.state.mainBotId)) moveEntry(entry, null)
        }
        for (const itemId of keep) {
          const entry = entryOf(itemId)
          if (entry !== undefined) moveEntry(entry, section.id)
        }
      }
      for (const itemId of Array.isArray(add) ? add : []) {
        const entry = entryOf(String(itemId))
        if (entry !== undefined) moveEntry(entry, section.id)
      }
      for (const itemId of Array.isArray(remove) ? remove : []) {
        const entry = entryOf(String(itemId))
        if (entry !== undefined && entry.sectionId === section.id) moveEntry(entry, null)
      }
      team.save()
      return section
    },

    order(ids) {
      if (!Array.isArray(ids)) throw fail('Section order must be an array of section ids')
      const all = list()
      const byId = new Map(all.map((section) => [section.id, section]))
      const next = []
      for (const id of ids) {
        const section = byId.get(id)
        if (section !== undefined) {
          next.push(section)
          byId.delete(id)
        }
      }
      for (const section of byId.values()) next.push(section)
      team.state.sections = next
      team.save()
      return next
    },

    remove(id) {
      const all = list()
      if (!all.some((section) => section.id === id)) throw fail('Unknown section')
      team.state.sections = all.filter((section) => section.id !== id)
      for (const entry of entries()) {
        if (entry.sectionId === id) delete entry.sectionId
      }
      team.save()
      return true
    },

    moveTo(entryId, sectionId) {
      if (entryId === team.state.mainBotId) return undefined
      const entry = team.bot(entryId) ?? team.state.rooms.find((room) => room.id === entryId)
      if (entry === undefined) return undefined
      if (sectionId === null || sectionId === '') {
        delete entry.sectionId
      } else if (list().some((section) => section.id === sectionId)) {
        entry.sectionId = sectionId
      } else {
        throw fail('Unknown section')
      }
      return entry
    },
  }
}
