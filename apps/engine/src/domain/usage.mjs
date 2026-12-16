// An hourly usage ledger, built from deltas of opencode's own totals.
//
// opencode exposes cumulative numbers only, so nothing can be recovered for the past.
// The sampler records what changed since the previous read into <data>/usage.jsonl,
// one row per local hour. A restart snapshots the totals without writing, so a restart
// does not count the whole history as one hour.

import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const SAMPLE_MS = 60_000
const KEEP_DAYS = 120

const hourOf = (date) => {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}`
}

const hourKeyIn = (timeZone) => {
  let format
  try {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    })
  } catch {
    format = new Intl.DateTimeFormat('en-CA', {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    })
  }
  const cache = new Map()
  return (ms) => {
    const slot = Math.floor(ms / 1000) * 1000
    let key = cache.get(slot)
    if (key === undefined) {
      const part = Object.fromEntries(format.formatToParts(new Date(slot)).map(({ type, value }) => [type, value]))
      key = `${part.year}-${part.month}-${part.day} ${part.hour}`
      cache.set(slot, key)
    }
    return key
  }
}

const totalsOf = (data) => {
  const tokens = data?.tokens ?? {}
  return {
    tokens: {
      input: tokens.input ?? 0,
      output: tokens.output ?? 0,
      reasoning: tokens.reasoning ?? 0,
      cacheRead: tokens.cache?.read ?? 0,
      cacheWrite: tokens.cache?.write ?? 0,
    },
    cost: typeof data?.cost === 'number' ? data.cost : 0,
    steps: data?.steps ?? 0,
    prompts: data?.prompts ?? 0,
  }
}

const deltaOf = (next, prev) => {
  const pick = (key) => Math.max(0, (next.tokens[key] ?? 0) - (prev.tokens[key] ?? 0))
  return {
    tokens: {
      input: pick('input'),
      output: pick('output'),
      reasoning: pick('reasoning'),
      cacheRead: pick('cacheRead'),
      cacheWrite: pick('cacheWrite'),
    },
    cost: Math.max(0, next.cost - prev.cost),
    steps: Math.max(0, next.steps - prev.steps),
    prompts: Math.max(0, next.prompts - prev.prompts),
  }
}

export function createUsage({ dataDir, opencode, team, log }) {
  const ledgerPath = join(dataDir, 'usage.jsonl')
  let previous = null
  let timer = null
  let reading = false
  let rows = null

  async function load() {
    if (rows !== null) return rows
    rows = []
    try {
      const raw = await readFile(ledgerPath, 'utf8')
      for (const line of raw.split('\n')) {
        if (line.trim() === '') continue
        try { rows.push(JSON.parse(line)) } catch { /* drop a torn line */ }
      }
    } catch { /* first run */ }
    return rows
  }

  async function save() {
    const cutoff = Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000
    rows = (rows ?? []).filter((row) => Date.parse(row.at) >= cutoff)
    await writeFile(ledgerPath, rows.map((row) => JSON.stringify(row)).join('\n') + (rows.length ? '\n' : ''), 'utf8')
  }

  async function sample() {
    if (reading) return undefined
    reading = true
    try {
      const raw = await opencode.request('/experimental/session/stats').catch(() => undefined)
      const data = raw?.data ?? raw
      if (data === undefined || data === null) return undefined
      const next = totalsOf(data)
      if (previous === null) {
        previous = next
        return undefined
      }
      const delta = deltaOf(next, previous)
      previous = next
      const touched = Object.values(delta.tokens).some((value) => value > 0) || delta.cost > 0 || delta.steps > 0
      if (!touched) return undefined

      const at = new Date()
      const hour = hourOf(at)
      const list = await load()
      const last = list.at(-1)
      if (last !== undefined && last.hour === hour) {
        for (const key of Object.keys(delta.tokens)) last.tokens[key] = (last.tokens[key] ?? 0) + delta.tokens[key]
        last.cost += delta.cost
        last.steps += delta.steps
        last.prompts += delta.prompts
        last.at = at.toISOString()
      } else {
        list.push({ hour, at: at.toISOString(), ...delta })
      }
      await save()
      log('debug', 'usage sample recorded', { hour, tokens: delta.tokens.input + delta.tokens.output })
      return delta
    } finally {
      reading = false
    }
  }

  return {
    // The first call only takes a baseline.
    async start() {
      await sample()
      timer = setInterval(() => { void sample() }, SAMPLE_MS)
      if (typeof timer.unref === 'function') timer.unref()
    },
    stop() { if (timer !== null) clearInterval(timer) },
    sample,
    async hourly({ hours = 24 } = {}) {
      const list = await load()
      const since = Date.now() - hours * 60 * 60 * 1000
      return list
        .filter((row) => Date.parse(row.at) >= since)
        .map((row) => ({ hour: row.hour, at: row.at, tokens: row.tokens, cost: row.cost, steps: row.steps, prompts: row.prompts }))
    },

    // DS Bot's Usage page view: hourly rows indexed by owner, model and kind. The ledger
    // is global, so every row belongs to the Main Bot and the default model bucket.
    async view({ timeZone } = {}) {
      await sample()
      const keyOf = hourKeyIn(typeof timeZone === 'string' && timeZone !== '' ? timeZone : undefined)
      const main = team?.main?.()
      const owners = main === undefined
        ? [{ key: 'other', kind: 'other' }]
        : [{ key: main.id, kind: 'bot', id: main.id, name: main.name }]
      const models = [{ key: 'opencode/default', provider: 'opencode', model: 'default', name: 'OpenCode' }]
      const kinds = ['chat']
      const buckets = new Map()
      for (const row of await load()) {
        const at = Date.parse(row.at)
        if (!Number.isFinite(at)) continue
        const hour = keyOf(at)
        const tokens = row.tokens ?? {}
        const bucket = buckets.get(hour) ?? [hour, 0, 0, 0, 0, 0, 0, 0, 0]
        bucket[4] += tokens.input ?? 0
        bucket[5] += tokens.cacheRead ?? 0
        bucket[6] += tokens.cacheWrite ?? 0
        bucket[7] += (tokens.output ?? 0) + (tokens.reasoning ?? 0)
        bucket[8] += row.prompts ?? row.steps ?? 1
        buckets.set(hour, bucket)
      }
      return {
        owners,
        models,
        kinds,
        rows: [...buckets.values()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
        now: keyOf(Date.now()),
        scanning: false,
      }
    },
  }
}
