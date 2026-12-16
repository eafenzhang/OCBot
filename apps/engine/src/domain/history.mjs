// A session's committed history as follow events, with stable numbering.
//
// The follow stream polls opencode's message log. Reading the newest page (descending and
// reversed) is what keeps a long session usable: reading the oldest page freezes the chat
// as soon as the log outgrows one page, because the tail is never in the window.
//
// A window that slides by one must not renumber: the UI appends by `seq` and would either
// see nothing new or replay everything. So this module remembers the number it gave each
// (message, block) and each user turn, and a message that leaves the window keeps its
// number if it ever comes back.

import { projectEvents, projectMessages } from './project.mjs'

const PAGE = 200
// How far back a full read goes. A window is enough to keep a chat live; opening one is
// the only moment we can afford to walk the log, and past a few thousand messages the
// transcript is unreadable anyway.
const FULL_LIMIT = 2000

export function createHistory({ opencode }) {
  const sessions = new Map()

  function entryFor(id) {
    let entry = sessions.get(id)
    if (entry === undefined) {
      entry = {
        seq: new Map(),
        nextSeq: 0,
        turns: new Map(),
        nextTurn: 0,
        assistantTurns: new Map(),
      }
      sessions.set(id, entry)
    }
    return entry
  }

  function numbering(entry) {
    return {
      seq(key) {
        const known = entry.seq.get(key)
        if (known !== undefined) return known
        const value = entry.nextSeq++
        entry.seq.set(key, value)
        return value
      },
      turn(message, fallback) {
        if (message?.type === 'user') {
          const known = entry.turns.get(message.id)
          if (known !== undefined) return known
          const value = entry.nextTurn++
          entry.turns.set(message.id, value)
          return value
        }
        if (typeof message?.id === 'string') {
          const known = entry.assistantTurns.get(message.id)
          if (known !== undefined) return known
          entry.assistantTurns.set(message.id, fallback)
        }
        return fallback
      },
    }
  }

  return {
    // A session's messages, newest page first. `full` walks the cursors back so opening a
    // chat shows its whole history; polling keeps to the newest page, which is all a live
    // chat needs and keeps the per-second cost flat.
    async view(id, { full = false } = {}) {
      const pages = []
      let page = await opencode.listMessages(id, `?limit=${PAGE}&order=desc`)
      let total = (page?.data ?? []).length
      pages.push(page)

      let cursor = page?.cursor?.previous ?? null
      while (full && cursor != null && total < FULL_LIMIT) {
        const older = await opencode.listMessages(id, `?cursor=${encodeURIComponent(cursor)}`)
        pages.push(older)
        total += (older?.data ?? []).length
        cursor = older?.cursor?.previous ?? null
      }

      // Each page is newest-first; oldest page first gives one ascending list.
      const recent = pages
        .map((entry) => (entry?.data ?? []).slice().reverse())
        .reverse()
        .flat()
      const committed = recent.filter((message) => message?.type !== 'assistant' || message?.time?.completed)
      const entry = entryFor(id)
      const events = projectEvents(committed, 0, numbering(entry))
      const last = recent.at(-1)
      const running = last?.type === 'assistant' && !last?.time?.completed ? last : null

      // opencode exposes one working-tree diff per session, not per turn. Attach a
      // review event after the newest committed reply while that diff has files, so
      // DS Bot's native Changes card can open workspace-changes (read live by seq).
      const lastAssistant = [...committed].reverse().find((message) => message?.type === 'assistant')
      if (lastAssistant !== undefined) {
        if (entry.lastAssistant !== lastAssistant.id) {
          entry.lastAssistant = lastAssistant.id
          const raw = await opencode.sessionDiff(id).catch(() => undefined)
          const list = Array.isArray(raw) ? raw : (raw?.data ?? [])
          const files = Array.isArray(list) ? list : []
          entry.changesAvailable = files.length > 0
          entry.changesFingerprint = files.map((file) => [
            String(file?.file ?? file?.path ?? ''),
            Number(file?.additions ?? file?.added ?? 0) || 0,
            Number(file?.deletions ?? file?.deleted ?? 0) || 0,
          ].join(':')).join('|')
        }
        if (entry.changesAvailable === true) {
          const seq = numbering(entry).seq('workspace/changes:' + lastAssistant.id + ':' + (entry.changesFingerprint ?? ''))
          const turns = events.filter((event) => event.type === 'turn/start')
          const turn = turns.length > 0 ? Number(turns.at(-1)?.data?.turn ?? turns.length) : 1
          events.push({
            seq,
            type: 'workspace/changes',
            time: Number(lastAssistant?.time?.created) || Date.now(),
            data: { turn, seq },
          })
        }
      }
      return {
        events,
        items: projectMessages(committed),
        ids: new Set(committed.map((message) => message.id)),
        running,
        hasMore: cursor != null,
      }
    },
  }
}