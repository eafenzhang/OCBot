// Compares DS Bot's channel contract with what the engine answers.
//
//   node scripts/compare-contract.mjs [--write]
//
// Reads third_party/DS-Bot/ds-bot/src/host/channel.js for every `case 'endpoint'`, and
// apps/engine/src/routes/bot.mjs for handler keys and the removed prefixes/endpoints.
// Prints implemented / removed / not-yet, grouped in one line each; with --write it
// refreshes the counts at the bottom of docs/gaps.md.

import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const channelPath = join(root, 'third_party', 'DS-Bot', 'ds-bot', 'src', 'host', 'channel.js')
const botPath = join(root, 'apps', 'engine', 'src', 'routes', 'bot.mjs')

const channel = readFileSync(channelPath, 'utf8')
const contract = [...new Set([...channel.matchAll(/case\s+['"]([a-z0-9-]+)['"]\s*:/g)].map((m) => m[1]))].sort()

const bot = readFileSync(botPath, 'utf8')
const handlers = new Set([...bot.matchAll(/\[\s*'([a-z0-9-]+)'\s*,\s*async/g)].map((m) => m[1]))

const removedBlock = bot.match(/const REMOVED_PREFIXES = \[([\s\S]*?)\]/)
const removedPrefixes = [...(removedBlock?.[1] ?? '').matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1])
const removedSetBlock = bot.match(/const REMOVED_ENDPOINTS = new Set\(\[([\s\S]*?)\]\)/)
const removedExact = new Set([...(removedSetBlock?.[1] ?? '').matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]))

const isRemoved = (endpoint) => removedExact.has(endpoint) || removedPrefixes.some((prefix) => endpoint.startsWith(prefix))

const implemented = contract.filter((e) => handlers.has(e))
const removed = contract.filter((e) => !handlers.has(e) && isRemoved(e))
const missing = contract.filter((e) => !handlers.has(e) && !isRemoved(e))

console.log(`contract:     ${contract.length}`)
console.log(`implemented:  ${implemented.length}`)
console.log(`removed:      ${removed.length}`)
console.log(`not yet:      ${missing.length}`)
console.log('')
console.log('implemented:', implemented.join(' '))
console.log('')
console.log('not yet:', missing.join(' '))

if (process.argv.includes('--write')) {
  const gapsPath = join(root, 'docs', 'gaps.md')
  const gaps = readFileSync(gapsPath, 'utf8')
  const marker = '<!-- contract-counts -->'
  const block = `${marker}\n\n| 项 | 数量 |\n| --- | --- |\n| DS Bot 契约端点 | ${contract.length} |\n| 已对接 | ${implemented.length} |\n| 已删除（返回 \`bot/unsupported\`） | ${removed.length} |\n| 未对接（返回 \`bot/not-implemented\`） | ${missing.length} |\n`
  const next = gaps.includes(marker)
    ? gaps.replace(new RegExp(marker + '[\\s\\S]*?(\n## |$)'), block + '$1')
    : gaps.trimEnd() + '\n\n' + block
  writeFileSync(gapsPath, next)
  console.log('')
  console.log('updated docs/gaps.md')
}